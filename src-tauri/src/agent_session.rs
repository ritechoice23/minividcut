//! The assistant behind the Edits chat. A Claude Code process stays open for the
//! edit being worked on, so the transcript and the list of editor actions are
//! sent once and a follow-up costs only its own words. Codex and OpenCode have no
//! such mode, so each of their requests carries everything.
//!
//! The answer is passed on while it is being written. Nothing here interprets it:
//! the interface checks every operation before showing it.

use crate::{
    agents::{
        ask, base_command, claude_args, claude_outcome, clean_effort, clean_model, find_program,
        kill_tree, AgentEngine, Captured, Choice, EditJob, Failure, Provider, Task, CANCEL,
        MAX_PROMPT, SEARCH_TIMEOUT,
    },
    video::background,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::hash_map::DefaultHasher,
    hash::{Hash, Hasher},
    io::{BufRead, BufReader, Read, Write},
    process::{Child, ChildStdin, Stdio},
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc::{self, RecvTimeoutError},
        Arc, Mutex, MutexGuard,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{ipc::Channel, AppHandle, Manager};

type Result<T> = std::result::Result<T, String>;

/// A process nobody has talked to for this long is closed.
const IDLE: Duration = Duration::from_secs(10 * 60);
const MAX_IMAGES: usize = 16;
const MAX_IMAGE_BYTES: usize = 400_000;

#[derive(Clone, Serialize, Debug, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum AgentEvent {
    /// The assistant is working but has written nothing yet.
    Thinking,
    /// The next piece of the summary of what it is thinking about.
    Thought { text: String },
    /// It began its answer, or began it again.
    Restart,
    /// The next piece of the answer's JSON.
    Text { text: String },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EditRequest {
    owner: String,
    provider: Provider,
    model: Option<String>,
    effort: Option<String>,
    /// What stays the same between requests: the rules, the actions, the transcript.
    intro: String,
    /// Earlier turns in short, for an assistant that does not remember them.
    history: String,
    turn: String,
    /// JPEG data addresses, sent only when the person allowed frames.
    images: Vec<String>,
}

struct Live {
    key: u64,
    child: Child,
    stdin: ChildStdin,
    lines: mpsc::Receiver<String>,
    errors: Arc<Mutex<String>>,
    used: Instant,
    _folder: tempfile::TempDir,
}

impl Drop for Live {
    fn drop(&mut self) {
        // Only signal a process that is still ours: after it is reaped its number may be reused.
        if matches!(self.child.try_wait(), Ok(None)) {
            kill_tree(self.child.id());
        }
        let _ = self.child.wait();
    }
}

#[derive(Default)]
pub struct EditSession {
    live: Mutex<Option<Live>>,
    /// Goes up when the session must end, so a request in progress does not keep its process.
    epoch: AtomicU64,
}

fn lock<T>(value: &Mutex<T>) -> MutexGuard<'_, T> {
    value.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// What one line of Claude's output means for the interface.
fn event_of(value: &Value) -> Option<AgentEvent> {
    if value.get("type")?.as_str()? != "stream_event" {
        return None;
    }
    let event = value.get("event")?;
    match event.get("type")?.as_str()? {
        "content_block_start" => match event.pointer("/content_block/type")?.as_str()? {
            "tool_use" => Some(AgentEvent::Restart),
            "thinking" => Some(AgentEvent::Thinking),
            _ => None,
        },
        "content_block_delta" => {
            let delta = event.get("delta")?;
            let piece = |name: &str| delta.get(name)?.as_str().map(str::to_owned);
            if let Some(text) = piece("partial_json") {
                return Some(AgentEvent::Text { text });
            }
            // Empty pieces only say that it is still thinking.
            piece("thinking").filter(|text| !text.is_empty()).map(|text| AgentEvent::Thought { text })
        }
        _ => None,
    }
}

fn message(text: &str, images: &[Vec<u8>]) -> Vec<u8> {
    let mut content = vec![json!({ "type": "text", "text": text })];
    content.extend(images.iter().map(|bytes| {
        json!({ "type": "image", "source": { "type": "base64", "media_type": "image/jpeg", "data": STANDARD.encode(bytes) } })
    }));
    let mut line = json!({ "type": "user", "message": { "role": "user", "content": content } })
        .to_string()
        .into_bytes();
    line.push(b'\n');
    line
}

fn read_images(images: &[String]) -> Result<Vec<Vec<u8>>> {
    if images.len() > MAX_IMAGES {
        return Err("Too many frames for one request.".into());
    }
    images
        .iter()
        .map(|address| {
            address
                .strip_prefix("data:image/jpeg;base64,")
                .filter(|data| data.len() <= MAX_IMAGE_BYTES)
                .and_then(|data| STANDARD.decode(data).ok())
                .ok_or_else(|| "A frame could not be read.".to_string())
        })
        .collect()
}

impl Live {
    fn start(key: u64, choice: Choice) -> std::result::Result<Self, Failure> {
        let failed = |error: std::io::Error| Failure::Failed(error.to_string());
        let path = find_program(Provider::Claude)
            .ok_or_else(|| Failure::Failed("Claude Code isn’t installed.".into()))?;
        let folder = tempfile::tempdir().map_err(failed)?;
        let mut command = base_command(&path);
        command
            .current_dir(folder.path())
            .env("PWD", folder.path())
            .env_remove("OLDPWD");
        claude_args(&mut command, folder.path(), Task::Assist, choice).map_err(failed)?;
        // Without this, thinking arrives as empty pieces and the person watches a blank wait.
        // A setting rather than a flag: a version that does not know it carries on.
        let settings = folder.path().join("settings.json");
        std::fs::write(&settings, r#"{"showThinkingSummaries":true}"#).map_err(failed)?;
        let mut child = command
            .arg("--settings")
            .arg(&settings)
            .args([
                "--input-format",
                "stream-json",
                "--output-format",
                "stream-json",
                "--verbose",
                "--include-partial-messages",
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(failed)?;
        let (sender, lines) = mpsc::channel();
        let (stdin, stdout, stderr) = (child.stdin.take(), child.stdout.take(), child.stderr.take());
        let (Some(stdin), Some(stdout), Some(stderr)) = (stdin, stdout, stderr) else {
            kill_tree(child.id());
            return Err(Failure::Failed("Could not talk to Claude Code.".into()));
        };
        thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                let Ok(line) = line else { break };
                if sender.send(line).is_err() {
                    break;
                }
            }
        });
        let errors = Arc::new(Mutex::new(String::new()));
        let sink = errors.clone();
        thread::spawn(move || {
            let mut reader = BufReader::new(stderr);
            let mut piece = [0u8; 4096];
            while let Ok(count @ 1..) = reader.read(&mut piece) {
                let mut kept = lock(&sink);
                if kept.len() < 64_000 {
                    kept.push_str(&String::from_utf8_lossy(&piece[..count]));
                }
            }
        });
        Ok(Self { key, child, stdin, lines, errors, used: Instant::now(), _folder: folder })
    }

    /// Sends one message and waits for its answer. An `Err(None)` means the process
    /// had already ended, so nothing was asked.
    fn turn(
        &mut self,
        line: &[u8],
        report: &dyn Fn(AgentEvent),
    ) -> std::result::Result<String, Option<Failure>> {
        if self.stdin.write_all(line).and_then(|()| self.stdin.flush()).is_err() {
            return Err(None);
        }
        let deadline = Instant::now() + SEARCH_TIMEOUT;
        let mut heard = false;
        loop {
            if CANCEL.load(Ordering::SeqCst) {
                return Err(Some(Failure::Canceled));
            }
            if Instant::now() >= deadline {
                return Err(Some(Failure::Failed(
                    "The assistant took too long to answer. Try again.".into(),
                )));
            }
            let line = match self.lines.recv_timeout(Duration::from_millis(40)) {
                Ok(line) => line,
                Err(RecvTimeoutError::Timeout) => continue,
                Err(RecvTimeoutError::Disconnected) if !heard => return Err(None),
                Err(RecvTimeoutError::Disconnected) => {
                    let errors = lock(&self.errors).clone();
                    return Err(claude_outcome(&Captured::ended(String::new(), errors)).err());
                }
            };
            heard = true;
            let Ok(value) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if value.get("type").and_then(Value::as_str) == Some("result") {
                self.used = Instant::now();
                return claude_outcome(&Captured::ended(line, String::new())).map_err(Some);
            }
            if let Some(event) = event_of(&value) {
                report(event);
            }
        }
    }
}

fn claude(
    session: &EditSession,
    choice: Choice,
    request: &EditRequest,
    images: &[Vec<u8>],
    report: &dyn Fn(AgentEvent),
) -> std::result::Result<String, Failure> {
    let mut hasher = DefaultHasher::new();
    (choice.model, choice.effort, &request.intro).hash(&mut hasher);
    let key = hasher.finish();
    let epoch = session.epoch.load(Ordering::SeqCst);
    let open = lock(&session.live).take().filter(|live| live.key == key);
    let keep = |live: Live| {
        if session.epoch.load(Ordering::SeqCst) == epoch {
            *lock(&session.live) = Some(live);
        }
    };
    if let Some(mut live) = open {
        match live.turn(&message(&request.turn, images), report) {
            Ok(answer) => {
                keep(live);
                return Ok(answer);
            }
            Err(Some(failure)) => return Err(failure),
            // It closed while waiting: start again below.
            Err(None) => {}
        }
    }
    let mut live = Live::start(key, choice)?;
    match live.turn(&message(&whole(request), images), report) {
        Ok(answer) => {
            keep(live);
            Ok(answer)
        }
        Err(Some(failure)) => Err(failure),
        Err(None) => {
            thread::sleep(Duration::from_millis(100));
            let errors = lock(&live.errors).clone();
            Err(claude_outcome(&Captured::ended(String::new(), errors))
                .err()
                .unwrap_or_else(|| Failure::Failed("Claude Code stopped unexpectedly.".into())))
        }
    }
}

fn whole(request: &EditRequest) -> String {
    [&request.intro, &request.history, &request.turn]
        .into_iter()
        .filter(|part| !part.is_empty())
        .map(String::as_str)
        .collect::<Vec<_>>()
        .join("\n\n")
}

#[tauri::command]
pub async fn run_edit_agent(
    app: AppHandle,
    request: EditRequest,
    events: Channel<AgentEvent>,
) -> Result<String> {
    if request.owner.is_empty() || request.owner.len() > 96 || request.turn.trim().is_empty() {
        return Err("Invalid edit request.".into());
    }
    if request.intro.len() + request.history.len() + request.turn.len() > MAX_PROMPT {
        return Err("The transcript is too long to send.".into());
    }
    let model = clean_model(request.model.clone())?;
    let effort = clean_effort(request.effort.clone())?;
    let images = read_images(&request.images)?;
    background(move || {
        let engine = app.state::<AgentEngine>();
        let _guard = engine
            .0
            .try_lock()
            .map_err(|_| "Another assistant task is still running.")?;
        let _job = EditJob::claim(request.owner.clone());
        let choice = Choice { model: model.as_deref(), effort: effort.as_deref() };
        let report = |event| {
            let _ = events.send(event);
        };
        report(AgentEvent::Thinking);
        let answer = match request.provider {
            Provider::Claude => {
                let answer = claude(&app.state::<EditSession>(), choice, &request, &images, &report);
                close_when_idle(app.clone());
                answer
            }
            other => ask(other, choice, Task::Assist, &whole(&request), &images, SEARCH_TIMEOUT),
        };
        answer.map_err(Failure::message)
    })
    .await
}

fn close_when_idle(app: AppHandle) {
    thread::spawn(move || {
        thread::sleep(IDLE + Duration::from_secs(1));
        let session = app.state::<EditSession>();
        let mut live = lock(&session.live);
        if live.as_ref().is_some_and(|live| live.used.elapsed() >= IDLE) {
            *live = None;
        }
    });
}

/// Closes the open process: the edit was closed, or another assistant was chosen.
#[tauri::command]
pub async fn end_edit_agent(app: AppHandle) -> Result<()> {
    background(move || {
        let session = app.state::<EditSession>();
        session.epoch.fetch_add(1, Ordering::SeqCst);
        let ended = lock(&session.live).take();
        drop(ended);
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(intro: &str, turn: &str) -> EditRequest {
        EditRequest {
            owner: "test".into(),
            provider: Provider::Claude,
            model: None,
            effort: None,
            intro: intro.into(),
            history: String::new(),
            turn: turn.into(),
            images: vec![],
        }
    }

    #[test]
    fn the_answer_and_its_thinking_are_passed_on() {
        let read = |text: &str| event_of(&serde_json::from_str(text).unwrap());
        assert_eq!(
            read(r#"{"type":"stream_event","event":{"type":"content_block_start","content_block":{"type":"tool_use"}}}"#),
            Some(AgentEvent::Restart)
        );
        assert_eq!(
            read(r#"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"input_json_delta","partial_json":"{\"re"}}}"#),
            Some(AgentEvent::Text { text: "{\"re".into() })
        );
        assert_eq!(
            read(r#"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"I'm cutting"}}}"#),
            Some(AgentEvent::Thought { text: "I'm cutting".into() })
        );
        assert_eq!(
            read(r#"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":""}}}"#),
            None
        );
        assert_eq!(read(r#"{"type":"system"}"#), None);
    }

    #[test]
    fn frames_must_be_small_jpegs() {
        assert_eq!(read_images(&["data:image/jpeg;base64,AAEC".into()]).unwrap(), vec![vec![0, 1, 2]]);
        assert!(read_images(&["data:image/png;base64,AAEC".into()]).is_err());
        assert!(read_images(&["https://example.com/a.jpg".into()]).is_err());
        assert!(read_images(&vec!["data:image/jpeg;base64,AAEC".into(); 17]).is_err());
    }

    #[test]
    fn a_fresh_start_sends_the_rules_the_history_and_the_request() {
        let mut full = request("rules", "do it");
        assert_eq!(whole(&full), "rules\n\ndo it");
        full.history = "earlier".into();
        assert_eq!(whole(&full), "rules\n\nearlier\n\ndo it");
    }

    #[test]
    #[ignore = "requires Claude Code signed in; sends two tiny requests"]
    fn live_claude_streams_and_remembers() {
        CANCEL.store(false, Ordering::SeqCst);
        let session = EditSession::default();
        let choice = Choice { model: Some("claude-opus-5-6"), effort: Some("medium") };
        let events = Mutex::new(vec![]);
        let report = |event| lock(&events).push(event);
        let intro = "Answer with \"reply\" and an empty \"ops\" list. The secret word is marzipan.";
        let puzzle = "Clips of 7, 11, 13, 17, 19, 23 and 29 seconds must fill two reels as evenly as possible, with the 11 and 17 second clips never in the same reel. Find the best split, prove that no other is better, and reply with it.";
        claude(&session, choice, &request(intro, puzzle), &[], &report).unwrap();
        assert!(lock(&events).iter().any(|event| matches!(event, AgentEvent::Thought { .. })), "no readable thinking");
        assert!(lock(&events).iter().any(|event| matches!(event, AgentEvent::Text { .. })));
        let first = lock(&session.live).as_ref().unwrap().child.id();
        let answer = claude(&session, choice, &request(intro, "Reply with the secret word."), &[], &report).unwrap();
        assert!(answer.contains("marzipan"), "{answer}");
        assert_eq!(lock(&session.live).as_ref().unwrap().child.id(), first, "the same process answered");
    }

    #[test]
    #[ignore = "requires Claude Code signed in and a mostly red JPEG in MINIVIDCUT_PICTURE_FIXTURE; sends one tiny request"]
    fn live_claude_sees_a_picture() {
        CANCEL.store(false, Ordering::SeqCst);
        let picture = std::fs::read(std::env::var("MINIVIDCUT_PICTURE_FIXTURE").unwrap()).unwrap();
        let session = EditSession::default();
        let choice = Choice { model: Some("claude-sonnet-5-6"), effort: Some("low") };
        let intro = "Answer with \"reply\" and an empty \"ops\" list.";
        let answer = claude(&session, choice, &request(intro, "Reply with the main colour of the attached picture, in one word."), &[picture], &|_| {}).unwrap();
        assert!(answer.to_lowercase().contains("red"), "{answer}");
    }
}
