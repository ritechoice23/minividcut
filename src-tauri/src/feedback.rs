//! Sends a problem report or feature request to the feedback worker (workers/feedback), which
//! files it as a public GitHub issue. The window's content policy keeps it from sending this itself.
use serde::{Deserialize, Serialize};
use std::time::Duration;

const DESK: &str = "https://minividcut-feedback.zionstack.com/issue";

#[derive(Deserialize, Serialize)]
pub struct Report {
    /// Made anew for each draft, so sending one twice files one issue.
    id: String,
    kind: String,
    title: String,
    details: String,
    steps: String,
    system: String,
}

#[derive(Deserialize)]
struct Filed {
    number: u64,
}

/// Files the report and answers with the issue's number.
#[tauri::command]
pub async fn send_feedback(report: Report) -> Result<u64, String> {
    send(DESK, &report).await
}

async fn send(address: &str, report: &Report) -> Result<u64, String> {
    let response = reqwest::Client::builder()
        .user_agent(concat!("MiniVidCut/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(8))
        // The worker gives GitHub 15 seconds.
        .timeout(Duration::from_secs(25))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "Could not start a network connection.".to_string())?
        .post(address)
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .body(serde_json::to_vec(report).map_err(|_| "Could not prepare your feedback.".to_string())?)
        .send()
        .await
        .map_err(|error| {
            if error.is_timeout() {
                "Sending took too long. Try again.".to_string()
            } else {
                "Could not reach the feedback service. Check your connection and try again.".to_string()
            }
        })?;
    match response.status().as_u16() {
        201 => {
            let body = response.bytes().await.map_err(|_| "The answer was interrupted. Try again.".to_string())?;
            serde_json::from_slice::<Filed>(&body)
                .map(|filed| filed.number)
                .map_err(|_| "Could not read the answer. Try again.".to_string())
        }
        400 | 413 => Err("The feedback service did not accept this text.".into()),
        409 => Err("This is already being sent. Try again in a minute.".into()),
        429 => Err("Too much feedback was sent recently. Try again later.".into()),
        _ => Err("The feedback service is not available right now.".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};

    fn report() -> Report {
        let text = |value: &str| value.to_string();
        Report { id: text("an-id"), kind: text("bug"), title: text("Title"), details: text("Ẹ kú “iṣẹ́”"), steps: text(""), system: text("") }
    }

    /// Answers one request, and hands back what was asked.
    fn answer(status: &'static str, body: &'static str) -> (String, std::thread::JoinHandle<String>) {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}/issue", listener.local_addr().unwrap());
        let asked = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut bytes = Vec::new();
            let mut part = [0; 4096];
            // The report is one JSON object, so the request is whole once that object closes.
            while !bytes.ends_with(b"}") {
                let read = stream.read(&mut part).unwrap();
                assert!(read > 0, "the request ended early");
                bytes.extend_from_slice(&part[..read]);
            }
            write!(stream, "HTTP/1.1 {status}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len()).unwrap();
            String::from_utf8(bytes).unwrap()
        });
        (address, asked)
    }

    #[test]
    fn sends_the_report_and_reads_the_issue_number() {
        let (address, asked) = answer("201 Created", r#"{"number":12}"#);
        assert_eq!(tauri::async_runtime::block_on(send(&address, &report())), Ok(12));
        let asked = asked.join().unwrap();
        assert!(asked.starts_with("POST /issue "));
        assert!(asked.contains(r#""details":"Ẹ kú “iṣẹ́”""#));
        // The worker turns away anything that says it is a web page.
        assert!(!asked.to_lowercase().contains("\r\norigin:"));
    }

    #[test]
    fn a_refusal_is_explained() {
        for (status, words) in [("429 Too Many Requests", "Try again later"), ("503 Service Unavailable", "not available"), ("201 Created", "Could not read")] {
            let (address, asked) = answer(status, "");
            let error = tauri::async_runtime::block_on(send(&address, &report())).unwrap_err();
            assert!(error.contains(words), "{status}: {error}");
            asked.join().unwrap();
        }
    }
}
