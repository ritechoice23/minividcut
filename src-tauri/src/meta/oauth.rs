//! The browser half of "Connect Facebook and Instagram": Facebook Login. The
//! system browser does the sign-in. Meta only sends people back to an address
//! registered for the app, and a live app needs an https one, so Meta redirects
//! to a small page on MiniVidCut's website that hands the answer on to a
//! one-shot listener on this PC (see website/app/meta/callback). The relay only
//! ever forwards to this PC's own loopback address.

use crate::youtube::oauth::{page, read_request, respond, CANCELED};
use std::{
    net::TcpListener,
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::{Duration, Instant},
};
use url::Url;

type Result<T> = std::result::Result<T, String>;

/// Bumped when Meta retires a version (they last about two years).
pub const GRAPH_VERSION: &str = "v24.0";
pub const SCOPES: &str = "pages_show_list,pages_read_engagement,pages_manage_posts,instagram_basic,instagram_content_publish";
/// Where the relay page hands the sign-in on. The port is fixed because the
/// relay page has to know it.
pub const PORT: u16 = 53684;
pub const CALLBACK_PATH: &str = "/meta/callback";
/// The address registered in the Meta app's Facebook Login settings.
pub const DEFAULT_REDIRECT: &str = "https://minividcut.zionstack.com/meta/callback/";

pub fn redirect_uri() -> String {
    option_env!("MINIVIDCUT_META_REDIRECT_URI")
        .map(str::trim)
        .filter(|address| !address.is_empty())
        .unwrap_or(DEFAULT_REDIRECT)
        .to_string()
}

pub fn authorization_url(app_id: &str, redirect: &str, state: &str) -> String {
    let mut url = Url::parse(&format!("https://www.facebook.com/{GRAPH_VERSION}/dialog/oauth")).expect("the authorization endpoint is a valid URL");
    url.query_pairs_mut()
        .append_pair("client_id", app_id)
        .append_pair("redirect_uri", redirect)
        .append_pair("state", state)
        .append_pair("response_type", "code")
        .append_pair("scope", SCOPES);
    url.into()
}

pub fn listen() -> Result<TcpListener> {
    TcpListener::bind(("127.0.0.1", PORT)).map_err(|_| "Another program is using the port Facebook sign-in needs. Close it and try again.".to_string())
}

#[derive(Debug, PartialEq, Eq)]
pub enum Callback {
    Code(String),
    Denied,
    /// Not Meta's answer to this attempt (a favicon request, a wrong state).
    Ignore,
}

/// Reads the request line the relay page sends the browser to. Anything that is
/// not for this attempt is ignored so a stray local request cannot end the sign-in.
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

/// Waits for the browser to come back, then returns the code. It gives up when
/// canceled or when `limit` passes.
pub fn wait_for_code(listener: &TcpListener, state: &str, cancel: &AtomicBool, limit: Duration) -> Result<String> {
    listener.set_nonblocking(true).map_err(|_| "Could not wait for the browser sign-in.")?;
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
                respond(&mut stream, "200 OK", &page("Facebook and Instagram connected", "You can close this tab and go back to MiniVidCut."));
                return Ok(code);
            }
            Callback::Denied => {
                respond(&mut stream, "200 OK", &page("Sign-in canceled", "Nothing was connected."));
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
    fn the_sign_in_address_asks_for_the_publishing_permissions() {
        let url = Url::parse(&authorization_url("app1", "https://example.test/cb/", "st")).unwrap();
        let get = |name: &str| url.query_pairs().find(|(k, _)| k == name).map(|(_, v)| v.into_owned());
        assert_eq!(url.host_str(), Some("www.facebook.com"));
        assert!(url.path().ends_with("/dialog/oauth"));
        assert_eq!(get("client_id").as_deref(), Some("app1"));
        assert_eq!(get("redirect_uri").as_deref(), Some("https://example.test/cb/"));
        assert_eq!(get("state").as_deref(), Some("st"));
        assert_eq!(get("response_type").as_deref(), Some("code"));
        let scope = get("scope").unwrap();
        for needed in ["pages_show_list", "pages_manage_posts", "instagram_content_publish"] {
            assert!(scope.split(',').any(|item| item == needed), "{needed} in {scope}");
        }
    }

    #[test]
    fn only_the_answer_to_this_attempt_counts() {
        let ok = "GET /meta/callback?code=abc%2Bdef&state=s1 HTTP/1.1\r\n\r\n";
        assert_eq!(parse_callback(ok, "s1"), Callback::Code("abc+def".into()));
        assert_eq!(parse_callback(ok, "other"), Callback::Ignore, "a wrong state is not ours");
        assert_eq!(parse_callback("GET /meta/callback?error=access_denied&state=s1 HTTP/1.1\r\n", "s1"), Callback::Denied);
        assert_eq!(parse_callback("GET /?code=abc&state=s1 HTTP/1.1\r\n", "s1"), Callback::Ignore, "wrong path");
        assert_eq!(parse_callback("GET /favicon.ico HTTP/1.1\r\n", "s1"), Callback::Ignore);
        assert_eq!(parse_callback("POST /meta/callback?code=a&state=s1 HTTP/1.1\r\n", "s1"), Callback::Ignore);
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
        stream.write_all(b"GET /meta/callback?code=thecode&state=s HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
        let mut reply = String::new();
        let _ = stream.read_to_string(&mut reply);
        assert!(reply.contains("Facebook and Instagram connected"));
        assert_eq!(waiting.join().unwrap(), Ok("thecode".into()));
    }
}
