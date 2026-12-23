//! Lets the assistant behind the Edits chat operate the editor. It is a small tool server that
//! only this computer can reach, open only while that assistant is. Every request must carry the
//! secret made for that one session, and all it can do is pass a call to the interface, which
//! owns the edit, checks the call and answers it. No files and no commands are reachable here.

use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read, Write},
    net::{Ipv4Addr, Shutdown, SocketAddr, TcpListener, TcpStream},
    sync::{
        atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering},
        mpsc, Arc, Mutex, MutexGuard,
    },
    thread,
    time::{Duration, Instant},
};

pub(crate) const SERVER: &str = "editor";
const PROTOCOL: &str = "2025-06-18";
const MAX_BODY: usize = 1_000_000;
const MAX_HEAD: u64 = 32_000;
const MAX_CONNECTIONS: usize = 12;
const SOCKET_WAIT: Duration = Duration::from_secs(10);
/// How long a finished connection may take to go quiet.
const CLOSE_WAIT: Duration = Duration::from_secs(1);
/// The interface measures sound and draws frames for some calls, so it gets a while.
pub(crate) const ANSWER_WAIT: Duration = Duration::from_secs(200);

/// A call for the interface to carry out.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Call {
    pub id: u64,
    pub name: String,
    pub args: Value,
}

/// What the interface answered: words for the assistant and, when allowed, small JPEG pictures.
#[derive(Deserialize, Clone, Debug, Default)]
pub struct Answer {
    text: String,
    #[serde(default)]
    images: Vec<String>,
    #[serde(default)]
    error: bool,
}

type Sink = Box<dyn Fn(Call) + Send>;

fn lock<T>(value: &Mutex<T>) -> MutexGuard<'_, T> {
    value
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

static NEXT: AtomicU64 = AtomicU64::new(1);
static WAITING: Mutex<Option<HashMap<u64, mpsc::Sender<Answer>>>> = Mutex::new(None);

/// Hands the interface's answer to the call that waits for it. One that no longer waits is ignored.
#[tauri::command]
pub fn answer_edit_tool(call: u64, answer: Answer) {
    let waiting = lock(&WAITING)
        .as_mut()
        .and_then(|calls| calls.remove(&call));
    if let Some(waiting) = waiting {
        let _ = waiting.send(answer);
    }
}

struct Shared {
    host: String,
    secret: String,
    tools: Value,
    /// Set only while a request is being worked on; without it no call can do anything.
    sink: Mutex<Option<Sink>>,
    closed: AtomicBool,
    connections: AtomicUsize,
    used: Mutex<Instant>,
    listed: AtomicBool,
}

pub(crate) struct ToolServer {
    shared: Arc<Shared>,
    address: SocketAddr,
}

impl Drop for ToolServer {
    fn drop(&mut self) {
        self.shared.closed.store(true, Ordering::SeqCst);
        // Wakes the listener so its thread ends.
        let _ = TcpStream::connect_timeout(&self.address, Duration::from_millis(200));
    }
}

impl ToolServer {
    pub(crate) fn open(tools: Value) -> std::io::Result<Self> {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
        let address = listener.local_addr()?;
        let mut bytes = [0u8; 32];
        getrandom::fill(&mut bytes).map_err(|error| std::io::Error::other(error.to_string()))?;
        let shared = Arc::new(Shared {
            host: address.to_string(),
            secret: bytes.iter().map(|byte| format!("{byte:02x}")).collect(),
            tools,
            sink: Mutex::new(None),
            closed: AtomicBool::new(false),
            connections: AtomicUsize::new(0),
            used: Mutex::new(Instant::now()),
            listed: AtomicBool::new(false),
        });
        let serving = shared.clone();
        thread::spawn(move || {
            for stream in listener.incoming() {
                if serving.closed.load(Ordering::SeqCst) {
                    break;
                }
                let Ok(stream) = stream else { continue };
                if serving.connections.fetch_add(1, Ordering::SeqCst) >= MAX_CONNECTIONS {
                    serving.connections.fetch_sub(1, Ordering::SeqCst);
                    continue;
                }
                let shared = serving.clone();
                thread::spawn(move || {
                    let _ = serve(&shared, stream);
                    shared.connections.fetch_sub(1, Ordering::SeqCst);
                });
            }
        });
        Ok(Self { shared, address })
    }

    /// The configuration that tells the assistant where its tools are.
    pub(crate) fn config(&self) -> Value {
        json!({ "mcpServers": { SERVER: {
            "type": "http",
            "url": self.url(),
            "headers": { "Authorization": format!("Bearer {}", self.shared.secret) },
        } } })
    }

    pub(crate) fn url(&self) -> String {
        format!("http://{}/", self.shared.host)
    }

    pub(crate) fn secret(&self) -> &str {
        &self.shared.secret
    }

    /// Whether an assistant got as far as asking what the tools are.
    pub(crate) fn listed(&self) -> bool {
        self.shared.listed.load(Ordering::SeqCst)
    }

    /// Passes calls to `sink` until the guard is dropped.
    pub(crate) fn attend(&self, sink: Sink) -> Attending<'_> {
        *lock(&self.shared.sink) = Some(sink);
        Attending(self)
    }

    /// How long ago the assistant last used a tool.
    pub(crate) fn quiet(&self) -> Duration {
        lock(&self.shared.used).elapsed()
    }
}

pub(crate) struct Attending<'a>(&'a ToolServer);

impl Drop for Attending<'_> {
    fn drop(&mut self) {
        *lock(&self.0.shared.sink) = None;
    }
}

/// Compares every byte, so the time taken says nothing about the secret.
fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |sum, (x, y)| sum | (x ^ y)) == 0
}

fn reply(stream: &mut TcpStream, status: &str, body: Option<&Value>) -> std::io::Result<()> {
    let body = body.map(Value::to_string).unwrap_or_default();
    write!(
        stream,
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )?;
    stream.flush()?;
    // Closing while part of the request is still unread makes the system reset the connection,
    // and the answer is lost with it. So say this side is done, then read what is left.
    stream.shutdown(Shutdown::Write)?;
    stream.set_read_timeout(Some(CLOSE_WAIT))?;
    let _ = std::io::copy(&mut stream.take(MAX_BODY as u64), &mut std::io::sink());
    Ok(())
}

fn serve(shared: &Shared, mut stream: TcpStream) -> std::io::Result<()> {
    stream.set_read_timeout(Some(SOCKET_WAIT))?;
    stream.set_write_timeout(Some(SOCKET_WAIT))?;
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut head = reader.by_ref().take(MAX_HEAD);
    let mut line = String::new();
    head.read_line(&mut line)?;
    let post = line.starts_with("POST / ");
    let mut headers = HashMap::new();
    loop {
        line.clear();
        if head.read_line(&mut line)? == 0 {
            return reply(&mut stream, "400 Bad Request", None);
        }
        let Some((name, value)) = line.trim_end().split_once(':') else {
            break;
        };
        headers.insert(name.trim().to_ascii_lowercase(), value.trim().to_owned());
    }
    let header = |name: &str| headers.get(name).map(String::as_str).unwrap_or("");
    // A web page can reach this address too, but it always names itself and never knows the secret.
    if headers.contains_key("origin") || header("host") != shared.host {
        return reply(&mut stream, "403 Forbidden", None);
    }
    let secret = header("authorization")
        .strip_prefix("Bearer ")
        .unwrap_or("");
    if !same(secret.as_bytes(), shared.secret.as_bytes()) {
        return reply(&mut stream, "401 Unauthorized", None);
    }
    if !post {
        return reply(&mut stream, "405 Method Not Allowed", None);
    }
    if !header("content-type").starts_with("application/json") {
        return reply(&mut stream, "415 Unsupported Media Type", None);
    }
    let length = match header("content-length").parse::<usize>() {
        Ok(length) if length <= MAX_BODY => length,
        Ok(_) => return reply(&mut stream, "413 Content Too Large", None),
        Err(_) => return reply(&mut stream, "411 Length Required", None),
    };
    let mut body = vec![0; length];
    reader.read_exact(&mut body)?;
    let Ok(message) = serde_json::from_slice::<Value>(&body) else {
        return reply(&mut stream, "400 Bad Request", None);
    };
    *lock(&shared.used) = Instant::now();
    match answer(shared, &message) {
        Some(answer) => reply(&mut stream, "200 OK", Some(&answer)),
        None => reply(&mut stream, "202 Accepted", None),
    }
}

/// Answers one message, or nothing when it only informs.
fn answer(shared: &Shared, message: &Value) -> Option<Value> {
    let id = message.get("id").filter(|id| !id.is_null())?;
    let result = match message.get("method").and_then(Value::as_str).unwrap_or("") {
        "initialize" => json!({
            "protocolVersion": message.pointer("/params/protocolVersion").and_then(Value::as_str).unwrap_or(PROTOCOL),
            "capabilities": { "tools": {} },
            "serverInfo": { "name": SERVER, "version": env!("CARGO_PKG_VERSION") },
        }),
        "ping" => json!({}),
        "tools/list" => {
            shared.listed.store(true, Ordering::SeqCst);
            json!({ "tools": shared.tools })
        }
        "tools/call" => {
            let name = message
                .pointer("/params/name")
                .and_then(Value::as_str)
                .unwrap_or("");
            let args = message
                .pointer("/params/arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));
            let known = shared
                .tools
                .as_array()
                .is_some_and(|tools| tools.iter().any(|tool| tool["name"] == name));
            let done = if known {
                carry_out(shared, name, args)
            } else {
                Answer {
                    text: format!("There is no tool called {name}."),
                    error: true,
                    ..Answer::default()
                }
            };
            let mut content = vec![json!({ "type": "text", "text": done.text })];
            content.extend(
                done.images
                    .iter()
                    .filter_map(|picture| picture.strip_prefix("data:image/jpeg;base64,"))
                    .map(|data| json!({ "type": "image", "data": data, "mimeType": "image/jpeg" })),
            );
            json!({ "content": content, "isError": done.error })
        }
        _ => {
            return Some(
                json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32601, "message": "Not supported" } }),
            )
        }
    };
    Some(json!({ "jsonrpc": "2.0", "id": id, "result": result }))
}

fn carry_out(shared: &Shared, name: &str, args: Value) -> Answer {
    let failed = |text: &str| Answer {
        text: text.into(),
        error: true,
        ..Answer::default()
    };
    let id = NEXT.fetch_add(1, Ordering::SeqCst);
    let (sender, receiver) = mpsc::channel();
    {
        let sink = lock(&shared.sink);
        let Some(sink) = sink.as_ref() else {
            return failed("The editor is not taking changes now: this request has ended.");
        };
        lock(&WAITING)
            .get_or_insert_with(HashMap::new)
            .insert(id, sender);
        sink(Call {
            id,
            name: name.into(),
            args,
        });
    }
    let done = receiver.recv_timeout(ANSWER_WAIT);
    if let Some(calls) = lock(&WAITING).as_mut() {
        calls.remove(&id);
    }
    *lock(&shared.used) = Instant::now();
    done.unwrap_or_else(|_| {
        failed(
            "The editor did not answer in time. Read the edit again before changing anything else.",
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn server() -> ToolServer {
        ToolServer::open(json!([{ "name": "read-edit", "description": "", "inputSchema": { "type": "object" } }])).unwrap()
    }

    fn send(
        server: &ToolServer,
        method: &str,
        extra: &str,
        secret: &str,
        body: &str,
    ) -> (String, Value) {
        let mut stream = TcpStream::connect(server.address).unwrap();
        write!(
            stream,
            "{method} / HTTP/1.1\r\nHost: {}\r\nAuthorization: Bearer {secret}\r\nContent-Type: application/json\r\n{extra}Content-Length: {}\r\n\r\n{body}",
            server.shared.host,
            body.len()
        )
        .unwrap();
        let mut text = String::new();
        stream.read_to_string(&mut text).unwrap();
        let (head, body) = text.split_once("\r\n\r\n").unwrap();
        (
            head.lines().next().unwrap()[9..12].into(),
            serde_json::from_str(body).unwrap_or(Value::Null),
        )
    }

    const CALL: &str = r#"{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"read-edit","arguments":{"from":2}}}"#;

    #[test]
    fn only_the_assistant_that_was_given_the_secret_gets_in() {
        let server = server();
        let secret = server.shared.secret.clone();
        assert!(server.address.ip().is_loopback());
        assert_eq!(send(&server, "POST", "", "wrong", CALL).0, "401");
        assert_eq!(send(&server, "POST", "", "", CALL).0, "401");
        assert_eq!(
            send(
                &server,
                "POST",
                "Origin: http://localhost\r\n",
                &secret,
                CALL
            )
            .0,
            "403"
        );
        assert_eq!(send(&server, "GET", "", &secret, "").0, "405");
        // The refusal still arrives when a long request was not read to its end.
        assert_eq!(send(&server, "POST", "", "wrong", &"x".repeat(400_000)).0, "401");
        assert_eq!(send(&server, "POST", "", &secret, "not json").0, "400");
        assert_ne!(secret, self::server().shared.secret);
    }

    #[test]
    fn a_page_that_renames_this_computer_is_refused() {
        let server = server();
        let mut stream = TcpStream::connect(server.address).unwrap();
        write!(
            stream,
            "POST / HTTP/1.1\r\nHost: evil.example\r\nAuthorization: Bearer {}\r\n\r\n",
            server.shared.secret
        )
        .unwrap();
        let mut text = String::new();
        stream.read_to_string(&mut text).unwrap();
        assert!(text.starts_with("HTTP/1.1 403"));
    }

    #[test]
    fn a_call_reaches_the_interface_and_its_answer_comes_back() {
        let server = server();
        let secret = server.shared.secret.clone();
        let refused = send(&server, "POST", "", &secret, CALL).1;
        assert_eq!(
            refused["result"]["isError"], true,
            "nothing is done outside a request"
        );
        let attending = server.attend(Box::new(|call| {
            assert_eq!(
                (call.name.as_str(), &call.args),
                ("read-edit", &json!({ "from": 2 }))
            );
            thread::spawn(move || {
                answer_edit_tool(
                    call.id,
                    Answer {
                        text: "10 s".into(),
                        images: vec!["data:image/jpeg;base64,AAEC".into(), "file:///x".into()],
                        error: false,
                    },
                );
            });
        }));
        let done = send(&server, "POST", "", &secret, CALL).1;
        assert_eq!(done["id"], 7);
        assert_eq!(
            done["result"]["content"],
            json!([{ "type": "text", "text": "10 s" }, { "type": "image", "data": "AAEC", "mimeType": "image/jpeg" }])
        );
        drop(attending);
        assert_eq!(
            send(&server, "POST", "", &secret, CALL).1["result"]["isError"],
            true
        );
        let unknown = send(
            &server,
            "POST",
            "",
            &secret,
            r#"{"id":1,"method":"tools/call","params":{"name":"run-shell"}}"#,
        )
        .1;
        assert_eq!(unknown["result"]["isError"], true);
        assert_eq!(
            send(
                &server,
                "POST",
                "",
                &secret,
                r#"{"id":1,"method":"server/discover"}"#
            )
            .1["error"]["code"],
            -32601
        );
        assert_eq!(
            send(
                &server,
                "POST",
                "",
                &secret,
                r#"{"method":"notifications/initialized"}"#
            )
            .0,
            "202"
        );
    }
}
