//! The browser half of "Connect a TikTok account": TikTok's Login Kit for
//! desktop apps. The system browser does the sign-in, TikTok redirects to a
//! one-shot listener on this PC, and PKCE ties the code to this attempt.
//!
//! TikTok differs from most providers in two ways: scopes are separated by
//! commas, and the PKCE challenge is the SHA-256 of the verifier written in
//! hexadecimal, not base64.

use crate::youtube::oauth::{page, random_token, read_request, respond, CANCELED};
use sha2::{Digest, Sha256};
use std::{
    net::TcpListener,
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::{Duration, Instant},
};
use url::Url;

type Result<T> = std::result::Result<T, String>;

pub const AUTH_ENDPOINT: &str = "https://www.tiktok.com/v2/auth/authorize/";
pub const SCOPES: &str = "user.info.basic,video.upload";
/// The address registered for this app in TikTok's developer portal. TikTok only
/// redirects to exact addresses, so the port cannot be chosen at random.
pub const PORT: u16 = 53683;
pub const CALLBACK_PATH: &str = "/tiktok/callback";

pub fn redirect_uri() -> String {
    format!("http://127.0.0.1:{PORT}{CALLBACK_PATH}")
}

pub struct Pkce {
    pub verifier: String,
    pub challenge: String,
}

impl Pkce {
    pub fn new() -> Result<Self> {
        Ok(Self::from_verifier(random_token(32)?))
    }

    pub fn from_verifier(verifier: String) -> Self {
        let challenge = Sha256::digest(verifier.as_bytes())
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        Self {
            verifier,
            challenge,
        }
    }
}

pub fn authorization_url(client_key: &str, challenge: &str, state: &str) -> String {
    let mut url = Url::parse(AUTH_ENDPOINT).expect("the authorization endpoint is a valid URL");
    url.query_pairs_mut()
        .append_pair("client_key", client_key)
        .append_pair("scope", SCOPES)
        .append_pair("response_type", "code")
        .append_pair("redirect_uri", &redirect_uri())
        .append_pair("state", state)
        .append_pair("code_challenge", challenge)
        .append_pair("code_challenge_method", "S256");
    url.into()
}

pub fn listen() -> Result<TcpListener> {
    TcpListener::bind(("127.0.0.1", PORT)).map_err(|_| {
        "Another program is using the port TikTok sign-in needs. Close it and try again.".to_string()
    })
}

#[derive(Debug, PartialEq, Eq)]
pub enum Callback {
    Code(String),
    Denied,
    /// Not TikTok's answer to this attempt (a favicon request, a wrong state).
    Ignore,
}

/// Reads the request line TikTok's redirect arrives as. Anything that is not
/// for this attempt is ignored so a stray local request cannot end the sign-in.
pub fn parse_callback(request: &str, state: &str) -> Callback {
    let mut parts = request.lines().next().unwrap_or("").split_whitespace();
    let (Some("GET"), Some(target)) = (parts.next(), parts.next()) else {
        return Callback::Ignore;
    };
    let Ok(url) = Url::parse("http://127.0.0.1").and_then(|base| base.join(target)) else {
        return Callback::Ignore;
    };
    if url.path() != CALLBACK_PATH {
        return Callback::Ignore;
    }
    let (mut code, mut error, mut returned) = (None, false, None);
    for (key, value) in url.query_pairs() {
        match key.as_ref() {
            "code" => code = Some(value.into_owned()),
            "error" => error = true,
            "state" => returned = Some(value.into_owned()),
            _ => {}
        }
    }
    if returned.as_deref() != Some(state) {
        return Callback::Ignore;
    }
    match code {
        Some(code) if !error && !code.is_empty() => Callback::Code(code),
        _ if error => Callback::Denied,
        _ => Callback::Ignore,
    }
}

/// Waits for TikTok to send the browser back, then returns the code. It gives
/// up when canceled or when `limit` passes.
pub fn wait_for_code(
    listener: &TcpListener,
    state: &str,
    cancel: &AtomicBool,
    limit: Duration,
) -> Result<String> {
    listener
        .set_nonblocking(true)
        .map_err(|_| "Could not wait for the browser sign-in.")?;
    let deadline = Instant::now() + limit;
    loop {
        if cancel.load(Ordering::SeqCst) {
            return Err(CANCELED.into());
        }
        if Instant::now() >= deadline {
            return Err("Sign-in timed out. Try again.".into());
        }
        let mut stream = match listener.accept() {
            Ok((stream, _)) => stream,
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                thread::sleep(Duration::from_millis(50));
                continue;
            }
            Err(_) => return Err("Could not wait for the browser sign-in.".into()),
        };
        match parse_callback(&read_request(&mut stream), state) {
            Callback::Code(code) => {
                respond(
                    &mut stream,
                    "200 OK",
                    &page(
                        "TikTok account connected",
                        "You can close this tab and go back to MiniVidCut.",
                    ),
                );
                return Ok(code);
            }
            Callback::Denied => {
                respond(
                    &mut stream,
                    "200 OK",
                    &page("Sign-in canceled", "Nothing was connected."),
                );
                return Err("Sign-in was canceled in the browser.".into());
            }
            Callback::Ignore => respond(&mut stream, "404 Not Found", ""),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    #[test]
    fn the_challenge_is_the_sha256_of_the_verifier_in_hex() {
        // SHA-256("abc"), the standard test vector.
        let pkce = Pkce::from_verifier("abc".into());
        assert_eq!(pkce.challenge, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        let fresh = Pkce::new().unwrap();
        assert!((43..=128).contains(&fresh.verifier.len()), "TikTok accepts 43 to 128 characters");
        assert_eq!(fresh.challenge.len(), 64);
        assert!(fresh.challenge.chars().all(|c| c.is_ascii_hexdigit()));
    }

    #[test]
    fn the_sign_in_address_uses_the_registered_redirect_and_comma_separated_scopes() {
        let url = Url::parse(&authorization_url("key123", "chal", "st")).unwrap();
        let get = |name: &str| url.query_pairs().find(|(k, _)| k == name).map(|(_, v)| v.into_owned());
        assert_eq!(url.host_str(), Some("www.tiktok.com"));
        assert_eq!(get("client_key").as_deref(), Some("key123"));
        assert_eq!(get("scope").as_deref(), Some("user.info.basic,video.upload"));
        assert_eq!(get("redirect_uri").as_deref(), Some("http://127.0.0.1:53683/tiktok/callback"));
        assert_eq!(get("code_challenge_method").as_deref(), Some("S256"));
        assert_eq!(get("state").as_deref(), Some("st"));
    }

    #[test]
    fn only_the_answer_to_this_attempt_counts() {
        let ok = "GET /tiktok/callback?code=abc%2Bdef&scopes=user.info.basic&state=s1 HTTP/1.1\r\n\r\n";
        assert_eq!(parse_callback(ok, "s1"), Callback::Code("abc+def".into()));
        assert_eq!(parse_callback(ok, "other"), Callback::Ignore, "a wrong state is not ours");
        assert_eq!(parse_callback("GET /tiktok/callback?error=access_denied&state=s1 HTTP/1.1\r\n", "s1"), Callback::Denied);
        assert_eq!(parse_callback("GET /?code=abc&state=s1 HTTP/1.1\r\n", "s1"), Callback::Ignore, "wrong path");
        assert_eq!(parse_callback("GET /favicon.ico HTTP/1.1\r\n", "s1"), Callback::Ignore);
        assert_eq!(parse_callback("POST /tiktok/callback?code=a&state=s1 HTTP/1.1\r\n", "s1"), Callback::Ignore);
    }

    #[test]
    fn waiting_ends_when_canceled_or_when_the_code_arrives() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let cancel = AtomicBool::new(true);
        assert_eq!(wait_for_code(&listener, "s", &cancel, Duration::from_secs(5)), Err(CANCELED.into()));

        let port = listener.local_addr().unwrap().port();
        let listener = Arc::new(listener);
        let waiting = {
            let listener = listener.clone();
            thread::spawn(move || wait_for_code(&listener, "s", &AtomicBool::new(false), Duration::from_secs(5)))
        };
        use std::io::{Read, Write};
        let mut stream = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
        stream.write_all(b"GET /tiktok/callback?code=thecode&state=s HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
        let mut reply = String::new();
        let _ = stream.read_to_string(&mut reply);
        assert!(reply.contains("TikTok account connected"));
        assert_eq!(waiting.join().unwrap(), Ok("thecode".into()));
    }
}
