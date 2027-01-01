//! The browser half of "Connect a YouTube channel": Google's OAuth flow for
//! desktop apps. The system browser does the sign-in, Google redirects to a
//! one-shot listener on this PC, and PKCE ties the code to this attempt.

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use sha2::{Digest, Sha256};
use std::{
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::{Duration, Instant},
};
use url::Url;

type Result<T> = std::result::Result<T, String>;

pub const AUTH_ENDPOINT: &str = "https://accounts.google.com/o/oauth2/v2/auth";
pub const SCOPE_UPLOAD: &str = "https://www.googleapis.com/auth/youtube.upload";
pub const SCOPE_READONLY: &str = "https://www.googleapis.com/auth/youtube.readonly";
/// Needed to make a live broadcast. Asked for only when someone chooses to go live on a channel.
pub const SCOPE_LIVE: &str = "https://www.googleapis.com/auth/youtube";

/// Sentinel errors the interface turns into friendly messages.
pub const CANCELED: &str = "canceled";

const MAX_REQUEST: usize = 8 * 1024;

pub struct Pkce {
    pub verifier: String,
    pub challenge: String,
}

impl Pkce {
    pub fn new() -> Result<Self> {
        Ok(Self::from_verifier(random_token(32)?))
    }

    pub fn from_verifier(verifier: String) -> Self {
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        Self {
            verifier,
            challenge,
        }
    }
}

/// An unguessable URL-safe string made of `bytes` random bytes.
pub fn random_token(bytes: usize) -> Result<String> {
    let mut buffer = vec![0u8; bytes];
    getrandom::fill(&mut buffer).map_err(|_| "Could not create a secure sign-in code.")?;
    Ok(URL_SAFE_NO_PAD.encode(buffer))
}

pub fn authorization_url(
    client_id: &str,
    redirect_uri: &str,
    challenge: &str,
    state: &str,
    live: bool,
) -> String {
    let mut scope = format!("{SCOPE_UPLOAD} {SCOPE_READONLY}");
    if live {
        scope = format!("{scope} {SCOPE_LIVE}");
    }
    let mut url = Url::parse(AUTH_ENDPOINT).expect("the authorization endpoint is a valid URL");
    url.query_pairs_mut()
        .append_pair("client_id", client_id)
        .append_pair("redirect_uri", redirect_uri)
        .append_pair("response_type", "code")
        .append_pair("scope", &scope)
        .append_pair("code_challenge", challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("state", state)
        // A refresh token is only issued with consent, and the account chooser
        // is how someone picks the Google account (and its channel) to connect.
        .append_pair("access_type", "offline")
        .append_pair("prompt", "select_account consent");
    url.into()
}

#[derive(Debug, PartialEq, Eq)]
pub enum Callback {
    Code(String),
    Denied,
    /// Not Google's answer to this attempt (a favicon request, a wrong state).
    Ignore,
}

/// Reads the request line Google's redirect arrives as. Anything that is not
/// for this attempt is ignored so a stray local request cannot end the sign-in.
pub fn parse_callback(request: &str, state: &str) -> Callback {
    let mut parts = request.lines().next().unwrap_or("").split_whitespace();
    let (Some("GET"), Some(target)) = (parts.next(), parts.next()) else {
        return Callback::Ignore;
    };
    let Ok(url) = Url::parse("http://127.0.0.1").and_then(|base| base.join(target)) else {
        return Callback::Ignore;
    };
    if url.path() != "/" {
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

pub(crate) fn page(heading: &str, detail: &str) -> String {
    format!(
        "<!doctype html><meta charset=utf-8><title>MiniVidCut</title>\
         <body style=\"font:16px system-ui;background:#101010;color:#eee;display:grid;\
         place-items:center;height:100vh;margin:0\"><main style=\"text-align:center\">\
         <h1 style=\"font-size:22px\">{heading}</h1><p style=\"color:#aaa\">{detail}</p></main>"
    )
}

pub(crate) fn respond(stream: &mut TcpStream, status: &str, body: &str) {
    let reply = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\n\
         Content-Length: {}\r\nCache-Control: no-store\r\n\
         Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'\r\n\
         Connection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(reply.as_bytes());
    let _ = stream.flush();
}

pub(crate) fn read_request(stream: &mut TcpStream) -> String {
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let mut data = Vec::new();
    let mut buffer = [0u8; 1024];
    while data.len() < MAX_REQUEST && !data.windows(4).any(|window| window == b"\r\n\r\n") {
        match stream.read(&mut buffer) {
            Ok(0) | Err(_) => break,
            Ok(count) => data.extend_from_slice(&buffer[..count]),
        }
    }
    String::from_utf8_lossy(&data).into_owned()
}

/// Waits for Google to send the browser back, then returns the code. It gives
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
                        "Channel connected",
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
    fn pkce_challenge_matches_the_rfc_7636_example() {
        let pkce = Pkce::from_verifier("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk".into());
        assert_eq!(
            pkce.challenge,
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
    }

    #[test]
    fn generated_codes_are_long_unique_and_url_safe() {
        let first = Pkce::new().unwrap();
        let second = Pkce::new().unwrap();
        assert_ne!(first.verifier, second.verifier);
        assert!((43..=128).contains(&first.verifier.len()));
        assert!(first
            .verifier
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'));
    }

    #[test]
    fn authorization_url_asks_for_a_refresh_token_with_pkce_and_both_scopes() {
        let url = Url::parse(&authorization_url(
            "id.apps.googleusercontent.com",
            "http://127.0.0.1:5000/",
            "challenge",
            "state1",
            false,
        ))
        .unwrap();
        assert_eq!(url.host_str(), Some("accounts.google.com"));
        let pairs: std::collections::HashMap<_, _> = url.query_pairs().into_owned().collect();
        assert_eq!(pairs["response_type"], "code");
        assert_eq!(pairs["code_challenge_method"], "S256");
        assert_eq!(pairs["access_type"], "offline");
        assert_eq!(pairs["redirect_uri"], "http://127.0.0.1:5000/");
        assert_eq!(pairs["state"], "state1");
        assert!(pairs["scope"].contains(SCOPE_UPLOAD) && pairs["scope"].contains(SCOPE_READONLY));
        assert!(pairs["prompt"].contains("consent"));
    }

    #[test]
    fn going_live_is_only_asked_for_when_it_was_chosen() {
        let scopes = |live| {
            let url = Url::parse(&authorization_url("id", "http://127.0.0.1:5000/", "c", "s", live)).unwrap();
            let scope = url.query_pairs().find(|(key, _)| key == "scope").unwrap().1.into_owned();
            scope.split(' ').map(str::to_owned).collect::<Vec<_>>()
        };
        assert_eq!(scopes(false), [SCOPE_UPLOAD, SCOPE_READONLY]);
        assert_eq!(scopes(true), [SCOPE_UPLOAD, SCOPE_READONLY, SCOPE_LIVE]);
    }

    #[test]
    fn only_the_matching_redirect_yields_a_code() {
        let ok = "GET /?state=abc&code=4%2F0AX HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n";
        assert_eq!(parse_callback(ok, "abc"), Callback::Code("4/0AX".into()));
        assert_eq!(parse_callback(ok, "other"), Callback::Ignore);
        assert_eq!(
            parse_callback("GET /?code=x HTTP/1.1\r\n\r\n", "abc"),
            Callback::Ignore
        );
        assert_eq!(
            parse_callback("GET /favicon.ico HTTP/1.1\r\n\r\n", "abc"),
            Callback::Ignore
        );
        assert_eq!(
            parse_callback("POST /?state=abc&code=x HTTP/1.1\r\n\r\n", "abc"),
            Callback::Ignore
        );
        assert_eq!(parse_callback("", "abc"), Callback::Ignore);
    }

    #[test]
    fn a_refusal_in_the_browser_is_reported_but_only_for_this_attempt() {
        let denied = "GET /?error=access_denied&state=abc HTTP/1.1\r\n\r\n";
        assert_eq!(parse_callback(denied, "abc"), Callback::Denied);
        assert_eq!(parse_callback(denied, "nope"), Callback::Ignore);
    }

    fn browser_visit(port: u16, target: &str) -> thread::JoinHandle<String> {
        let target = target.to_owned();
        thread::spawn(move || {
            let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
            stream.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
            write!(stream, "GET {target} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").unwrap();
            let mut reply = String::new();
            stream.read_to_string(&mut reply).unwrap();
            reply
        })
    }

    #[test]
    fn the_listener_skips_stray_requests_and_returns_the_real_code() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let cancel = AtomicBool::new(false);
        let browser = thread::spawn(move || {
            let stray = browser_visit(port, "/favicon.ico").join().unwrap();
            let real = browser_visit(port, "/?state=s1&code=the-code").join().unwrap();
            (stray, real)
        });
        let code = wait_for_code(&listener, "s1", &cancel, Duration::from_secs(10)).unwrap();
        assert_eq!(code, "the-code");
        let (stray, reply) = browser.join().unwrap();
        assert!(stray.starts_with("HTTP/1.1 404"));
        assert!(reply.starts_with("HTTP/1.1 200") && reply.contains("Channel connected"));
    }

    #[test]
    fn waiting_stops_on_cancel_and_on_timeout() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let cancel = Arc::new(AtomicBool::new(false));
        let stopper = {
            let cancel = cancel.clone();
            thread::spawn(move || {
                thread::sleep(Duration::from_millis(150));
                cancel.store(true, Ordering::SeqCst);
            })
        };
        let started = Instant::now();
        let result = wait_for_code(&listener, "s", &cancel, Duration::from_secs(30));
        stopper.join().unwrap();
        assert_eq!(result, Err(CANCELED.to_string()));
        assert!(started.elapsed() < Duration::from_secs(5));

        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let idle = AtomicBool::new(false);
        let result = wait_for_code(&listener, "s", &idle, Duration::from_millis(200));
        assert!(result.unwrap_err().contains("timed out"));
    }
}
