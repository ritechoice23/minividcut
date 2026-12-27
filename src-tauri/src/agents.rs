//! Lets people use an assistant they already have installed (Claude Code,
//! Codex or OpenCode) to pick clips, instead of the small on-device model.
//!
//! MiniVidCut never reads, stores or asks for the assistant's credentials. It
//! launches the unmodified command line tool, which keeps its own sign-in, and
//! sends it transcript text (and, in Edits, small sample frames when the person
//! allowed that separately). Every call runs from an empty temporary
//! folder with tools disabled (or sandboxed) because transcripts are untrusted.

use crate::{
    agent_tools::{ToolServer, SERVER},
    video::background,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs,
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicU32, Ordering},
        mpsc, Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{ipc::Channel, AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

#[cfg(unix)]
use std::os::unix::process::CommandExt;
#[cfg(windows)]
use std::{
    ffi::c_void,
    os::windows::{
        io::{AsRawHandle, FromRawHandle, OwnedHandle, RawHandle},
        process::CommandExt,
    },
};

type Result<T> = std::result::Result<T, String>;

#[cfg(windows)]
const NO_WINDOW: u32 = 0x0800_0000;
const PROBE_TIMEOUT: Duration = Duration::from_secs(15);
pub(crate) const SEARCH_TIMEOUT: Duration = Duration::from_secs(240);
const TEST_TIMEOUT: Duration = Duration::from_secs(90);
const LOGIN_TIMEOUT: Duration = Duration::from_secs(300);
/// How long the output of a stopped tool may take to arrive.
const DRAIN_WAIT: Duration = Duration::from_secs(2);
const BUSY_WAIT: Duration = Duration::from_secs(300);
pub(crate) const MAX_PROMPT: usize = 2_000_000;
const MAX_CAPTURE: usize = 4_000_000;

/// Sentinel errors the interface turns into friendly messages.
pub(crate) const SIGNED_OUT: &str = "signed-out";
pub(crate) const CANCELED: &str = "canceled";

/// Sites the app may open on the user's behalf: sign-in and install pages.
const LINK_HOSTS: [&str; 7] = [
    "claude.com",
    "claude.ai",
    "anthropic.com",
    "openai.com",
    "chatgpt.com",
    "opencode.ai",
    "github.com",
];

const CLIPS_SYSTEM: &str =
    "You select clips from transcripts and answer only with the requested structured output.";
const TITLES_SYSTEM: &str =
    "You write titles and descriptions for short videos and answer only with the requested structured output.";
const EDIT_SYSTEM: &str =
    "You are a careful video editor. You change a timeline only through the operations you are given, never claim a change you did not return as an operation, and answer only with the requested structured output.";
pub(crate) const TOOLS_SYSTEM: &str =
    "You are a careful video editor working inside a video editor. You change the video only with the tools you are given, look at what each change did, and never say something was done unless a tool confirmed it.";
const PING: &str =
    "Return exactly one clip: start 0, end 0, score 1, reason \"ok\". Respond with JSON only.";

/// Clips are given as transcript line numbers, never as timestamps, so a
/// model cannot invent a boundary that is not in the transcript.
const SCHEMA: &str = r#"{"type":"object","additionalProperties":false,"required":["clips"],"properties":{"clips":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["start","end","score","reason"],"properties":{"start":{"type":"integer"},"end":{"type":"integer"},"score":{"type":"number"},"reason":{"type":"string"}}}}}}"#;

/// Clip titles (with a short description each) come back as a list too, so one call can title several clips.
const TITLE_SCHEMA: &str = r#"{"type":"object","additionalProperties":false,"required":["titles"],"properties":{"titles":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["id","title","description"],"properties":{"id":{"type":"integer"},"title":{"type":"string"},"description":{"type":"string"}}}}}}"#;

/// Edit suggestions for the Edits tab: stretches to cut and one line to open with, again as transcript line numbers.
/// Every property is required and every object closed so the stricter providers accept it.
const EDIT_SCHEMA: &str = r#"{"type":"object","additionalProperties":false,"required":["cuts","hook"],"properties":{"cuts":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["start","end","reason"],"properties":{"start":{"type":"integer"},"end":{"type":"integer"},"reason":{"type":"string"}}}},"hook":{"type":"object","additionalProperties":false,"required":["line","score","reason"],"properties":{"line":{"type":"integer"},"score":{"type":"number"},"reason":{"type":"string"}}}}}"#;

/// A typed request in the Edits tab: a short reply and a list of operations, each with its own closed shape.
/// `action` runs one of the editor's own actions; its arguments are name and value pairs because stricter
/// providers refuse an open object. A test in tests/edit-ai.test.mjs keeps this list and the prompt in step.
const ASSIST_SCHEMA: &str = r#"{"type":"object","additionalProperties":false,"required":["reply","ops"],"properties":{"reply":{"type":"string"},"ops":{"type":"array","items":{"anyOf":[{"type":"object","additionalProperties":false,"required":["op","id","args","reason"],"properties":{"op":{"type":"string","enum":["action"]},"id":{"type":"string"},"args":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["name","value"],"properties":{"name":{"type":"string"},"value":{"type":"string"}}}},"reason":{"type":"string"}}},{"type":"object","additionalProperties":false,"required":["op","start","end","reason"],"properties":{"op":{"type":"string","enum":["cut"]},"start":{"type":"integer"},"end":{"type":"integer"},"reason":{"type":"string"}}},{"type":"object","additionalProperties":false,"required":["op","line","reason"],"properties":{"op":{"type":"string","enum":["hook"]},"line":{"type":"integer"},"reason":{"type":"string"}}},{"type":"object","additionalProperties":false,"required":["op","line","text","seconds","reason"],"properties":{"op":{"type":"string","enum":["text"]},"line":{"type":"integer"},"text":{"type":"string"},"seconds":{"type":"number"},"reason":{"type":"string"}}},{"type":"object","additionalProperties":false,"required":["op","start","end","kind","reason"],"properties":{"op":{"type":"string","enum":["effect"]},"start":{"type":"integer"},"end":{"type":"integer"},"kind":{"type":"string","enum":["punch-in","slow-zoom","zoom-back","pan-left","pan-right","tilt-up","tilt-down","handheld","shake","pulse","sway","bounce-in","spin-in","glow","dream","leak","rainbow","flare","rays","bokeh","spotlight","flash","flicker","vignette","dim","grain","dust","film-burn","scan-lines","tape","print-dots","rain","snow","fog","sparkles","fireflies","embers","bubbles","confetti","petals","hearts","blur","tilt-shift","zoom-blur","pixelate","colour-split","glitch","waves","ghost","mirror","mirror-down","four-up","three-up","sketch","negative","letterbox","rounded","white-frame","thin-frame","film-strip","viewfinder","fade-in","fade-out","colour-pop","black-white"]},"reason":{"type":"string"}}},{"type":"object","additionalProperties":false,"required":["op","line","kind","reason"],"properties":{"op":{"type":"string","enum":["transition"]},"line":{"type":"integer"},"kind":{"type":"string","enum":["crossfade","blur","dip-black","dip-white","flash","push","cover","drop","rise","quick-zoom","grow","spin","swipe","diagonal","doors","blinds","clock","checker","iris","diamond","star","heart"]},"reason":{"type":"string"}}},{"type":"object","additionalProperties":false,"required":["op","line","text","reason"],"properties":{"op":{"type":"string","enum":["fix"]},"line":{"type":"integer"},"text":{"type":"string"},"reason":{"type":"string"}}}]}}}}"#;

/// OpenCode cannot enforce a schema or disable tools by flag, so each call
/// runs as an agent that denies every permission. An unlocked OpenCode agent
/// writes files when a transcript tells it to.
pub(crate) const OPENCODE_AGENT: &str = "clipfinder";
fn opencode_config(system: &str) -> String {
    serde_json::json!({
        "$schema": "https://opencode.ai/config.json",
        "agents": { OPENCODE_AGENT: {
            "description": "Works on transcripts and timelines",
            "mode": "primary",
            "system": format!("{system} Answer with JSON only."),
            "permissions": [{ "action": "*", "resource": "*", "effect": "deny" }],
        } },
    })
    .to_string()
}

pub(crate) static CANCEL: AtomicBool = AtomicBool::new(false);
static ACTIVE_PID: AtomicU32 = AtomicU32::new(0);

/// One sign-in, test or search at a time.
#[derive(Default)]
pub struct AgentEngine(pub(crate) Mutex<()>);

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Claude,
    Codex,
    Opencode,
}

impl Provider {
    const ALL: [Provider; 3] = [Provider::Claude, Provider::Codex, Provider::Opencode];

    fn program(self) -> &'static str {
        match self {
            Provider::Claude => "claude",
            Provider::Codex => "codex",
            Provider::Opencode => "opencode",
        }
    }

    pub(crate) fn name(self) -> &'static str {
        match self {
            Provider::Claude => "Claude Code",
            Provider::Codex => "Codex",
            Provider::Opencode => "OpenCode",
        }
    }

    fn login_args(self) -> &'static [&'static str] {
        match self {
            Provider::Claude | Provider::Opencode => &["auth", "login"],
            Provider::Codex => &["login"],
        }
    }
}

/// What the assistant is asked to do. It decides the shape of the answer.
#[derive(Clone, Copy, Deserialize, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Task {
    Clips,
    Titles,
    Edit,
    Assist,
}

impl Task {
    fn schema(self) -> &'static str {
        match self {
            Task::Clips => SCHEMA,
            Task::Titles => TITLE_SCHEMA,
            Task::Edit => EDIT_SCHEMA,
            Task::Assist => ASSIST_SCHEMA,
        }
    }

    fn system(self) -> &'static str {
        match self {
            Task::Clips => CLIPS_SYSTEM,
            Task::Titles => TITLES_SYSTEM,
            Task::Edit | Task::Assist => EDIT_SYSTEM,
        }
    }
}

/// What a request runs with. Nothing chosen means the assistant's own default.
#[derive(Clone, Copy, Default)]
pub(crate) struct Choice<'a> {
    pub model: Option<&'a str>,
    pub effort: Option<&'a str>,
}

// ---------------------------------------------------------------- processes

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum Stop {
    Finished,
    Canceled,
    TimedOut,
}

#[derive(Clone, Debug)]
pub(crate) struct Captured {
    success: bool,
    stopped: Stop,
    stdout: String,
    stderr: String,
}

impl Captured {
    /// The output of a process that answered, for the readers above.
    pub(crate) fn ended(stdout: String, stderr: String) -> Self {
        Self { success: true, stopped: Stop::Finished, stdout, stderr }
    }
}

type LineSink = Arc<dyn Fn(&str) + Send + Sync>;

pub(crate) fn base_command(program: impl AsRef<std::ffi::OsStr>) -> Command {
    let mut command = Command::new(program);
    #[cfg(windows)]
    command.creation_flags(NO_WINDOW);
    // Its own process group, so stopping a job can end everything it started.
    #[cfg(unix)]
    command.process_group(0);
    // Started from the Dock or a launcher, the app has none of the folders a shell adds. The tools
    // need them as well: most are scripts that look for Node.js on their own.
    #[cfg(unix)]
    if let Ok(path) = std::env::join_paths(search_dirs()) {
        command.env("PATH", path);
    }
    command
}

/// A started tool and everything it starts, so stopping it leaves nothing behind.
///
/// On Windows that is a job object. `taskkill /T` lists the tree once and then ends what it
/// listed, so a process started in between lived on and kept the output open: stopping then
/// waited for it to end by itself.
pub(crate) struct ProcessTree {
    #[cfg(windows)]
    job: Option<OwnedHandle>,
}

impl ProcessTree {
    /// Call it right after the start: only what the tool starts from then on belongs to the tree.
    #[cfg(windows)]
    pub(crate) fn of(child: &Child) -> Self {
        #[link(name = "kernel32")]
        extern "system" {
            fn CreateJobObjectW(attributes: *mut c_void, name: *const u16) -> RawHandle;
            fn AssignProcessToJobObject(job: RawHandle, process: RawHandle) -> i32;
        }
        // No limits are set, so what a tool leaves running when it finishes by itself is left alone.
        let job = unsafe {
            let job = CreateJobObjectW(std::ptr::null_mut(), std::ptr::null());
            (!job.is_null()).then(|| OwnedHandle::from_raw_handle(job))
        };
        Self {
            job: job.filter(|job| unsafe {
                AssignProcessToJobObject(job.as_raw_handle(), child.as_raw_handle()) != 0
            }),
        }
    }

    #[cfg(unix)]
    pub(crate) fn of(_child: &Child) -> Self {
        Self {}
    }

    /// For sign-in, which may open the browser: a job would close the person's browser with it.
    fn loose() -> Self {
        Self {
            #[cfg(windows)]
            job: None,
        }
    }

    /// Only for a child that has not been waited for: after that its number may be reused.
    #[cfg(windows)]
    pub(crate) fn kill(&self, child: &mut Child) {
        #[link(name = "kernel32")]
        extern "system" {
            fn TerminateJobObject(job: RawHandle, code: u32) -> i32;
        }
        let ended = self.job.as_ref().is_some_and(|job| unsafe { TerminateJobObject(job.as_raw_handle(), 1) != 0 });
        if !ended {
            let root = std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into());
            let _ = base_command(PathBuf::from(root).join("System32/taskkill.exe"))
                .args(["/PID", &child.id().to_string(), "/T", "/F"])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
            // taskkill can fail, and the caller waits for this process next.
            let _ = child.kill();
        }
    }

    #[cfg(unix)]
    pub(crate) fn kill(&self, child: &mut Child) {
        // The job leads its own process group (see `base_command`), so a negative
        // id reaches the tool and everything it launched.
        if let Ok(pid) = i32::try_from(child.id()) {
            if pid > 1 {
                unsafe { libc::kill(-pid, libc::SIGKILL) };
            }
        }
    }
}

fn pump(stream: impl Read + Send + 'static, sink: Option<LineSink>) -> mpsc::Receiver<String> {
    let (sender, whole) = mpsc::channel();
    thread::spawn(move || {
        let mut reader = BufReader::new(stream);
        let mut all = Vec::new();
        let mut line = Vec::new();
        loop {
            line.clear();
            match reader.read_until(b'\n', &mut line) {
                Ok(0) | Err(_) => break,
                Ok(_) => {
                    if let Some(sink) = &sink {
                        sink(&String::from_utf8_lossy(&line));
                    }
                    if all.len() < MAX_CAPTURE {
                        all.extend_from_slice(&line);
                    }
                }
            }
        }
        let _ = sender.send(String::from_utf8_lossy(&all).into_owned());
    });
    whole
}

/// Runs a command to completion with a time limit. Input goes to stdin from a
/// separate thread so a large transcript cannot deadlock against the output.
/// Only cancellable runs react to `cancel_agent_job`.
fn run(
    command: &mut Command,
    input: Option<Vec<u8>>,
    limit: Duration,
    sink: Option<LineSink>,
    cancellable: bool,
) -> Result<Captured> {
    run_in(command, input, limit, sink, cancellable, ProcessTree::of)
}

fn run_in(
    command: &mut Command,
    input: Option<Vec<u8>>,
    limit: Duration,
    sink: Option<LineSink>,
    cancellable: bool,
    hold: impl FnOnce(&Child) -> ProcessTree,
) -> Result<Captured> {
    command
        .stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = command
        .spawn()
        .map_err(|error| format!("Could not start the assistant: {error}"))?;
    let tree = hold(&child);
    if cancellable {
        ACTIVE_PID.store(child.id(), Ordering::SeqCst);
    }
    let writer = input.and_then(|data| {
        child.stdin.take().map(|mut stdin| {
            thread::spawn(move || {
                let _ = stdin.write_all(&data);
            })
        })
    });
    let stdout = child.stdout.take().map(|stream| pump(stream, sink.clone()));
    let stderr = child.stderr.take().map(|stream| pump(stream, sink));
    let deadline = Instant::now() + limit;
    let (stopped, status) = loop {
        match child.try_wait() {
            Ok(Some(status)) => break (Stop::Finished, Some(status)),
            Ok(None) => {}
            Err(error) => {
                tree.kill(&mut child);
                return Err(error.to_string());
            }
        }
        let stop = if cancellable && CANCEL.load(Ordering::SeqCst) {
            Some(Stop::Canceled)
        } else if Instant::now() >= deadline {
            Some(Stop::TimedOut)
        } else {
            None
        };
        if let Some(stop) = stop {
            tree.kill(&mut child);
            let _ = child.wait();
            break (stop, None);
        }
        thread::sleep(Duration::from_millis(40));
    };
    if cancellable {
        ACTIVE_PID.store(0, Ordering::SeqCst);
    }
    // Whatever outlives a stopped tool may hold its pipes open, and nobody waits for that.
    let collect = |whole: Option<mpsc::Receiver<String>>| {
        whole
            .and_then(|whole| match stopped {
                Stop::Finished => whole.recv().ok(),
                _ => whole.recv_timeout(DRAIN_WAIT).ok(),
            })
            .unwrap_or_default()
    };
    if let Some(writer) = writer.filter(|_| stopped == Stop::Finished) {
        let _ = writer.join();
    }
    let (stdout, stderr) = (collect(stdout), collect(stderr));
    Ok(Captured {
        success: status.is_some_and(|status| status.success()),
        stopped,
        stdout,
        stderr,
    })
}

// Editing and clip search share one assistant process. A queued or old job
// must never stop a different owner's process.
static EDIT_OWNER: Mutex<Option<String>> = Mutex::new(None);

/// Reads the owner through a poisoned lock too: a panic elsewhere must not
/// leave cancellation permanently disabled.
fn edit_owner() -> Option<String> {
    EDIT_OWNER
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .clone()
}

/// Names the running edit job for as long as it lasts. Clearing it on drop
/// means an early return or a panic inside the job still hands cancellation
/// back to clip search.
pub(crate) struct EditJob;

impl EditJob {
    pub(crate) fn claim(owner: String) -> Self {
        *EDIT_OWNER
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(owner);
        CANCEL.store(false, Ordering::SeqCst);
        EditJob
    }
}

impl Drop for EditJob {
    fn drop(&mut self) {
        *EDIT_OWNER
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = None;
    }
}

#[tauri::command]
pub fn cancel_edit_agent(owner: String) {
    if edit_owner().as_deref() == Some(&owner) {
        CANCEL.store(true, Ordering::SeqCst);
    }
}

#[tauri::command]
pub fn cancel_agent_job() {
    if edit_owner().is_none() {
        CANCEL.store(true, Ordering::SeqCst);
    }
}

async fn exclusive<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    background(move || {
        let engine = app.state::<AgentEngine>();
        // Titles and Find clips can overlap, so wait a while for the assistant
        // to be free rather than failing the second one.
        let deadline = Instant::now() + BUSY_WAIT;
        let _job = loop {
            match engine.0.try_lock() {
                Ok(guard) => break guard,
                Err(std::sync::TryLockError::WouldBlock) if Instant::now() < deadline => {
                    thread::sleep(Duration::from_millis(100));
                }
                Err(_) => return Err("Another assistant task is still running.".to_string()),
            }
        };
        CANCEL.store(false, Ordering::SeqCst);
        work()
    })
    .await
}

// ---------------------------------------------------------------- detection

fn search_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|path| std::env::split_paths(&path).collect())
        .unwrap_or_default();
    // A program started from the Start menu (or the Dock, or a launcher) may
    // not see folders that were added to PATH by a shell profile, so check
    // the usual homes too.
    #[cfg(windows)]
    let homes: &[(&str, &str)] = &[
        ("USERPROFILE", ".local/bin"),
        ("USERPROFILE", ".opencode/bin"),
        ("APPDATA", "npm"),
        ("ProgramFiles", "nodejs"),
        ("LOCALAPPDATA", "Microsoft/WinGet/Links"),
    ];
    #[cfg(unix)]
    let homes: &[(&str, &str)] = &[
        ("HOME", ".local/bin"),
        ("HOME", ".opencode/bin"),
        ("HOME", ".claude/local"),
        ("HOME", ".npm-global/bin"),
        ("HOME", ".bun/bin"),
        ("HOME", ".volta/bin"),
        ("HOME", "bin"),
    ];
    for (variable, sub) in homes {
        if let Some(base) = std::env::var_os(variable) {
            dirs.push(PathBuf::from(base).join(sub));
        }
    }
    #[cfg(unix)]
    {
        if let Some(home) = std::env::var_os("HOME") {
            dirs.extend(node_dirs(Path::new(&home)));
        }
        for fixed in ["/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin", "/usr/bin", "/bin"] {
            dirs.push(PathBuf::from(fixed));
        }
    }
    dirs
}

/// Where the usual Node.js version managers keep what `npm install -g` installs, which only a
/// shell profile would add to PATH. With several versions the newest comes first.
#[cfg(unix)]
fn node_dirs(home: &Path) -> Vec<PathBuf> {
    let mut versions: Vec<(Vec<u32>, PathBuf)> = std::fs::read_dir(home.join(".nvm/versions/node"))
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| {
            let name = entry.file_name().to_string_lossy().into_owned();
            let number = name.trim_start_matches('v').split('.').map(|part| part.parse().unwrap_or(0)).collect();
            (number, entry.path().join("bin"))
        })
        .collect();
    versions.sort_by(|a, b| b.0.cmp(&a.0));
    let others = [
        ".local/share/fnm/aliases/default/bin",
        "Library/Application Support/fnm/aliases/default/bin",
        ".local/share/mise/shims",
        ".asdf/shims",
        ".local/share/pnpm",
        "Library/pnpm",
    ];
    versions.into_iter().map(|(_, dir)| dir).chain(others.map(|sub| home.join(sub))).collect()
}

#[cfg(windows)]
fn find_in(dirs: &[PathBuf], program: &str) -> Option<PathBuf> {
    dirs.iter().find_map(|dir| {
        ["exe", "cmd", "bat"]
            .iter()
            .map(|extension| dir.join(format!("{program}.{extension}")))
            .find(|candidate| candidate.is_file())
    })
}

#[cfg(unix)]
fn find_in(dirs: &[PathBuf], program: &str) -> Option<PathBuf> {
    use std::os::unix::fs::PermissionsExt;
    dirs.iter()
        .map(|dir| dir.join(program))
        .find(|candidate| {
            candidate
                .metadata()
                .is_ok_and(|info| info.is_file() && info.permissions().mode() & 0o111 != 0)
        })
}

pub(crate) fn find_program(provider: Provider) -> Option<PathBuf> {
    find_in(&search_dirs(), provider.program())
}

#[derive(Serialize)]
pub struct AgentInfo {
    id: Provider,
    installed: bool,
    version: Option<String>,
}

fn probe(provider: Provider) -> AgentInfo {
    let Some(path) = find_program(provider) else {
        return AgentInfo {
            id: provider,
            installed: false,
            version: None,
        };
    };
    let version = run(
        base_command(&path).arg("--version"),
        None,
        PROBE_TIMEOUT,
        None,
        false,
    )
    .ok()
    .filter(|out| out.success)
    .and_then(|out| {
        strip_ansi(&format!("{}\n{}", out.stdout, out.stderr))
            .lines()
            .map(str::trim)
            .find(|line| !line.is_empty())
            .map(|line| line.chars().take(60).collect())
    });
    AgentInfo {
        id: provider,
        installed: true,
        version,
    }
}

#[tauri::command]
pub async fn detect_agents() -> Result<Vec<AgentInfo>> {
    background(|| {
        let handles: Vec<_> = Provider::ALL
            .into_iter()
            .map(|provider| thread::spawn(move || probe(provider)))
            .collect();
        Ok(handles
            .into_iter()
            .zip(Provider::ALL)
            .map(|(handle, provider)| {
                handle.join().unwrap_or(AgentInfo {
                    id: provider,
                    installed: false,
                    version: None,
                })
            })
            .collect())
    })
    .await
}

#[derive(Serialize, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Signin {
    Unknown,
    Out,
    In,
}

/// A quick local check. It can say "signed out" with certainty, but "signed
/// in" only means credentials exist: an expired login still reports as signed
/// in, so only a real test call proves an assistant is ready.
fn classify_signin(provider: Provider, out: &Captured) -> Signin {
    if out.stopped != Stop::Finished {
        return Signin::Unknown;
    }
    match provider {
        Provider::Claude => serde_json::from_str::<Value>(out.stdout.trim())
            .ok()
            .and_then(|value| value.get("loggedIn").and_then(Value::as_bool))
            .map_or(
                Signin::Unknown,
                |on| if on { Signin::In } else { Signin::Out },
            ),
        Provider::Codex => {
            if out.success {
                Signin::In
            } else {
                Signin::Out
            }
        }
        Provider::Opencode => {
            if !out.success {
                return Signin::Unknown;
            }
            let connected = strip_ansi(&out.stdout).lines().any(|line| {
                let line = line.to_lowercase();
                line.contains("stored") || line.contains("environment")
            });
            if connected {
                Signin::In
            } else {
                Signin::Out
            }
        }
    }
}

#[tauri::command]
pub async fn agent_signin_state(provider: Provider) -> Result<Signin> {
    background(move || {
        let Some(path) = find_program(provider) else {
            return Ok(Signin::Unknown);
        };
        let args: &[&str] = match provider {
            Provider::Claude => &["auth", "status", "--json"],
            Provider::Codex => &["login", "status"],
            Provider::Opencode => &["auth", "list"],
        };
        Ok(run(
            base_command(&path).args(args),
            None,
            PROBE_TIMEOUT,
            None,
            false,
        )
        .map_or(Signin::Unknown, |out| classify_signin(provider, &out)))
    })
    .await
}

/// A model an assistant offers, with the thinking levels it supports.
#[derive(Serialize, Debug, PartialEq, Eq)]
pub struct AgentModel {
    id: String,
    name: String,
    efforts: Vec<String>,
}

fn codex_models(text: &str) -> Vec<AgentModel> {
    let Ok(catalog) = serde_json::from_str::<Value>(text) else {
        return vec![];
    };
    let text = |value: &Value, key: &str| value.get(key).and_then(Value::as_str).map(str::to_owned);
    catalog
        .get("models")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|model| text(model, "visibility").as_deref() == Some("list"))
        .filter_map(|model| {
            let id = clean_model(text(model, "slug")).ok()??;
            let efforts = model
                .get("supported_reasoning_levels")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(|level| clean_effort(text(level, "effort")).ok()?)
                .collect();
            Some(AgentModel { name: text(model, "display_name").unwrap_or_else(|| id.clone()), id, efforts })
        })
        .take(100)
        .collect()
}

fn opencode_models(text: &str) -> Vec<AgentModel> {
    strip_ansi(text)
        .lines()
        .map(str::trim)
        .filter(|line| line.contains('/') && !line.contains(char::is_whitespace))
        .take(2000)
        .map(|line| AgentModel { id: line.into(), name: line.into(), efforts: vec![] })
        .collect()
}

/// The models the installed assistant lists itself. Claude Code has no such list, so the interface keeps a short one.
#[tauri::command]
pub async fn agent_models(provider: Provider) -> Result<Vec<AgentModel>> {
    background(move || {
        let args: &[&str] = match provider {
            Provider::Claude => return Ok(vec![]),
            Provider::Codex => &["debug", "models"],
            Provider::Opencode => &["models"],
        };
        let path = find_program(provider).ok_or(format!("{} isn’t installed.", provider.name()))?;
        let out = run(base_command(&path).args(args), None, Duration::from_secs(30), None, false)?;
        Ok(match provider {
            Provider::Codex => codex_models(&out.stdout),
            _ => opencode_models(&out.stdout),
        })
    })
    .await
}

// ------------------------------------------------------------------ sign-in

/// Pulls the first web address out of a line of tool output.
fn find_url(line: &str) -> Option<String> {
    let start = line.find("https://")?;
    let url: String = line[start..]
        .chars()
        .take_while(|c| !c.is_whitespace() && !matches!(c, '"' | '\'' | '<' | '>'))
        .collect();
    let url = url.trim_end_matches(['.', ',', ')', ';']);
    (url.len() > "https://".len()).then(|| url.to_owned())
}

/// Only https links to the assistants' own sites may be opened.
fn allowed_url(url: &str) -> bool {
    if url.len() > 4096 || url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return false;
    }
    let Some(rest) = url.strip_prefix("https://") else {
        return false;
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() || authority.contains(['@', '\\']) {
        return false;
    }
    let (host, port) = authority.split_once(':').unwrap_or((authority, ""));
    if !port.chars().all(|c| c.is_ascii_digit()) {
        return false;
    }
    let host = host.to_ascii_lowercase();
    LINK_HOSTS
        .iter()
        .any(|allowed| host == *allowed || host.ends_with(&format!(".{allowed}")))
}

#[tauri::command]
pub fn open_agent_link(app: AppHandle, url: String) -> Result<()> {
    if !allowed_url(&url) {
        return Err("That link can’t be opened from here.".into());
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|error| error.to_string())
}

/// The command line that opens a tool in its own visible console window. It
/// returns at once, so the interface decides when the user is done.
#[cfg(windows)]
fn console_line(title: &str, path: &Path, args: &[&str]) -> String {
    format!(
        "/d /c start \"{title} sign-in\" \"{}\" {}",
        path.display(),
        args.join(" ")
    )
}

/// Quotes one word for a POSIX shell.
#[cfg(unix)]
fn shell_word(word: &str) -> String {
    format!("'{}'", word.replace('\'', "'\\''"))
}

/// The shell command a terminal window runs for the tool's sign-in.
#[cfg(unix)]
fn console_script(path: &Path, args: &[&str]) -> String {
    let mut words = vec![shell_word(&path.display().to_string())];
    words.extend(args.iter().map(|arg| shell_word(arg)));
    words.join(" ")
}

/// Opens a visible terminal running `script` and returns at once.
#[cfg(target_os = "macos")]
fn open_terminal(script: &str) -> Result<()> {
    let escaped = script.replace('\\', "\\\\").replace('"', "\\\"");
    let mut command = base_command("/usr/bin/osascript");
    command
        .args(["-e", &format!("tell application \"Terminal\" to do script \"{escaped}\"")])
        .args(["-e", "tell application \"Terminal\" to activate"]);
    let out = run(&mut command, None, PROBE_TIMEOUT, None, false)?;
    if out.success {
        Ok(())
    } else {
        Err("Couldn’t open the sign-in window.".into())
    }
}

#[cfg(all(unix, not(target_os = "macos")))]
fn open_terminal(script: &str) -> Result<()> {
    let hold = format!("{script}; printf '\\nPress Enter to close this window. '; read _");
    let dirs = search_dirs();
    // (program, arguments that precede the command to run)
    let terminals: [(&str, &[&str]); 6] = [
        ("x-terminal-emulator", &["-e"]),
        ("gnome-terminal", &["--"]),
        ("konsole", &["-e"]),
        ("xfce4-terminal", &["-x"]),
        ("alacritty", &["-e"]),
        ("xterm", &["-e"]),
    ];
    for (program, lead) in terminals {
        let Some(path) = find_in(&dirs, program) else {
            continue;
        };
        if base_command(path)
            .args(lead)
            .args(["sh", "-c", &hold])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .is_ok()
        {
            return Ok(());
        }
    }
    Err("Couldn’t find a terminal to open. Run the sign-in command in your own terminal.".into())
}

/// Runs the tool's own sign-in. The tool opens the browser, waits for the
/// user to approve there and exits. With `terminal` the real tool opens in a
/// visible console instead, for tools that need one to sign in; that returns
/// at once and the interface asks the user when they are done.
fn login(provider: Provider, terminal: bool, urls: &Channel<String>) -> Result<()> {
    let path =
        find_program(provider).ok_or_else(|| format!("{} isn’t installed.", provider.name()))?;
    if terminal {
        #[cfg(windows)]
        {
            let shell = std::env::var_os("ComSpec").unwrap_or_else(|| "cmd.exe".into());
            let mut command = base_command(shell);
            command.raw_arg(console_line(provider.name(), &path, provider.login_args()));
            let out = run_in(&mut command, None, PROBE_TIMEOUT, None, false, |_| ProcessTree::loose())?;
            return if out.success {
                Ok(())
            } else {
                Err("Couldn’t open the sign-in window.".into())
            };
        }
        #[cfg(unix)]
        return open_terminal(&console_script(&path, provider.login_args()));
    }
    let sent = Arc::new(AtomicBool::new(false));
    let channel = urls.clone();
    let sink: LineSink = Arc::new(move |line| {
        if let Some(url) = find_url(line).filter(|url| allowed_url(url)) {
            if !sent.swap(true, Ordering::SeqCst) {
                let _ = channel.send(url);
            }
        }
    });
    let mut command = base_command(&path);
    command
        .args(provider.login_args())
        .current_dir(std::env::temp_dir());
    let out = run_in(&mut command, None, LOGIN_TIMEOUT, Some(sink), true, |_| ProcessTree::loose())?;
    match out.stopped {
        Stop::Canceled => Err(CANCELED.into()),
        Stop::TimedOut => Err("Sign-in timed out. Try again.".into()),
        Stop::Finished if out.success => Ok(()),
        Stop::Finished => Err("Sign-in didn’t finish. Try again.".into()),
    }
}

#[tauri::command]
pub async fn agent_login(
    app: AppHandle,
    provider: Provider,
    terminal: bool,
    urls: Channel<String>,
) -> Result<()> {
    exclusive(app, move || login(provider, terminal, &urls)).await
}

// ------------------------------------------------------------------ search

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Failure {
    SignedOut,
    Canceled,
    Failed(String),
}

impl Failure {
    pub(crate) fn message(self) -> String {
        match self {
            Failure::SignedOut => SIGNED_OUT.into(),
            Failure::Canceled => CANCELED.into(),
            Failure::Failed(text) => text,
        }
    }
}

fn strip_ansi(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c != '\u{1b}' {
            out.push(c);
        } else if chars.peek() == Some(&'[') {
            chars.next();
            for next in chars.by_ref() {
                if next.is_ascii_alphabetic() {
                    break;
                }
            }
        }
    }
    out
}

/// Error output without the noise assistants print about unrelated plugins.
fn relevant(text: &str) -> String {
    strip_ansi(text)
        .lines()
        .filter(|line| !line.contains("rmcp::") && !line.trim().is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

pub(crate) fn looks_signed_out(text: &str) -> bool {
    let text = relevant(text).to_lowercase();
    [
        "not logged in",
        "please log in",
        "log in again",
        "/login",
        "unauthorized",
        "401",
        "invalid api key",
        "authentication",
        "sign in",
        "no model is available",
    ]
    .iter()
    .any(|marker| text.contains(marker))
}

pub(crate) fn short(text: &str) -> String {
    let line = relevant(text)
        .lines()
        .last()
        .unwrap_or("")
        .trim()
        .to_owned();
    line.chars().take(200).collect()
}

fn finished(out: &Captured) -> std::result::Result<(), Failure> {
    match out.stopped {
        Stop::Canceled => Err(Failure::Canceled),
        Stop::TimedOut => Err(Failure::Failed(
            "The assistant took too long to answer. Try again.".into(),
        )),
        Stop::Finished => Ok(()),
    }
}

/// Finds the JSON object in a model's reply, which may be wrapped in a code
/// fence or a sentence.
fn extract_json(text: &str) -> Option<String> {
    let start = text.find('{')?;
    let end = text.rfind('}')?;
    let slice = text.get(start..=end)?;
    serde_json::from_str::<Value>(slice)
        .ok()
        .map(|_| slice.to_owned())
}

pub(crate) fn claude_outcome(out: &Captured) -> std::result::Result<String, Failure> {
    let value = claude_result(out)?;
    match value
        .get("structured_output")
        .filter(|answer| !answer.is_null())
    {
        Some(answer) => Ok(answer.to_string()),
        None => Err(Failure::Failed(
            "Claude Code didn’t return a usable answer.".into(),
        )),
    }
}

/// The closing words of an assistant that worked with tools.
pub(crate) fn claude_words(out: &Captured) -> std::result::Result<String, Failure> {
    let value = claude_result(out)?;
    Ok(value.get("result").and_then(Value::as_str).unwrap_or("").trim().to_owned())
}

fn claude_result(out: &Captured) -> std::result::Result<Value, Failure> {
    finished(out)?;
    let value: Value = serde_json::from_str(out.stdout.trim()).map_err(|_| {
        Failure::Failed(match short(&out.stderr) {
            text if text.is_empty() => "Claude Code stopped unexpectedly.".into(),
            text => text,
        })
    })?;
    if value.get("is_error").and_then(Value::as_bool) == Some(true) {
        let result = value.get("result").and_then(Value::as_str).unwrap_or("");
        let status = value.get("api_error_status").and_then(Value::as_u64);
        return Err(if status == Some(401) || looks_signed_out(result) {
            Failure::SignedOut
        } else {
            Failure::Failed(result.chars().take(200).collect())
        });
    }
    Ok(value)
}

fn codex_outcome(answer: Option<String>, out: &Captured) -> std::result::Result<String, Failure> {
    finished(out)?;
    if let Some(answer) = answer.filter(|text| out.success && !text.trim().is_empty()) {
        return Ok(answer.trim().to_owned());
    }
    Err(if looks_signed_out(&out.stderr) {
        Failure::SignedOut
    } else {
        Failure::Failed(match short(&out.stderr) {
            text if text.is_empty() => "Codex didn’t return an answer.".into(),
            text => text,
        })
    })
}

fn opencode_outcome(out: &Captured) -> std::result::Result<String, Failure> {
    finished(out)?;
    let mut text = String::new();
    let mut error = None;
    for line in out.stdout.lines() {
        let Ok(event) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        match event.get("type").and_then(Value::as_str) {
            Some("text") => {
                if let Some(part) = event.pointer("/part/text").and_then(Value::as_str) {
                    text.push_str(part);
                }
            }
            Some("error") => {
                error = event
                    .pointer("/error/message")
                    .and_then(Value::as_str)
                    .map(str::to_owned);
            }
            _ => {}
        }
    }
    if let Some(json) = extract_json(&text) {
        return Ok(json);
    }
    let detail = error.unwrap_or_else(|| short(&out.stderr));
    Err(if looks_signed_out(&detail) {
        Failure::SignedOut
    } else if detail.is_empty() {
        Failure::Failed("OpenCode didn’t return a usable answer.".into())
    } else {
        Failure::Failed(detail.chars().take(200).collect())
    })
}

pub(crate) fn ask(
    provider: Provider,
    choice: Choice,
    task: Task,
    prompt: &str,
    images: &[Vec<u8>],
    limit: Duration,
) -> std::result::Result<String, Failure> {
    let path = find_program(provider)
        .ok_or_else(|| Failure::Failed(format!("{} isn’t installed.", provider.name())))?;
    let folder = tempfile::tempdir().map_err(|error| Failure::Failed(error.to_string()))?;
    let dir = folder.path();
    let (shape, system) = (task.schema(), task.system());
    let failed = |error: std::io::Error| Failure::Failed(error.to_string());
    let input = Some(prompt.as_bytes().to_vec());
    let mut command = base_command(&path);
    // Some tools trust a PWD inherited from the shell that started MiniVidCut over
    // the real working directory, and would then read another folder's settings.
    command
        .current_dir(dir)
        .env("PWD", dir)
        .env_remove("OLDPWD");
    match provider {
        Provider::Claude => {
            claude_args(&mut command, dir, task, choice, None).map_err(failed)?;
            command.args(["--output-format", "json"]);
            let out = run(&mut command, input, limit, None, true).map_err(Failure::Failed)?;
            claude_outcome(&out)
        }
        Provider::Codex => {
            let schema = dir.join("schema.json");
            let answer = dir.join("answer.txt");
            // Written without a byte-order mark, which Codex rejects.
            fs::write(&schema, shape).map_err(failed)?;
            command
                .args([
                    "exec",
                    "--ephemeral",
                    "--skip-git-repo-check",
                    "-s",
                    "read-only",
                    "--ignore-user-config",
                    "--ignore-rules",
                ]);
            if let Some(effort) = choice.effort {
                command.arg("-c").arg(format!("model_reasoning_effort={effort}"));
            }
            if let Some(model) = choice.model {
                command.args(["-m", model]);
            }
            for path in write_images(dir, images).map_err(failed)? {
                command.arg("-i").arg(path);
            }
            command
                .arg("--output-schema")
                .arg(&schema)
                .arg("-o")
                .arg(&answer)
                .arg("-");
            let out = run(&mut command, input, limit, None, true).map_err(Failure::Failed)?;
            codex_outcome(fs::read_to_string(&answer).ok(), &out)
        }
        Provider::Opencode => {
            fs::write(dir.join("opencode.json"), opencode_config(system)).map_err(failed)?;
            // A private server loads this folder's config straight away. The
            // shared background service loads a new folder lazily, so its first
            // request would not see the locked agent.
            command.args([
                "run",
                "--standalone",
                "--format",
                "json",
                "--agent",
                OPENCODE_AGENT,
            ]);
            if let Some(model) = choice.model {
                command.args(["--model", model]);
            }
            for path in write_images(dir, images).map_err(failed)? {
                command.arg("-f").arg(path);
            }
            let out = run(&mut command, input, limit, None, true).map_err(Failure::Failed)?;
            opencode_outcome(&out)
        }
    }
}

/// The locked-down Claude Code call every task shares: no tools, no user plugins
/// or servers, no saved session. A lean call costs a fraction of one that loads
/// the user's setup.
///
/// With `editor` it gets the editor's own tools and nothing else, and answers in plain words.
pub(crate) fn claude_args(
    command: &mut Command,
    dir: &Path,
    task: Task,
    choice: Choice,
    editor: Option<&ToolServer>,
) -> std::io::Result<()> {
    let mcp = dir.join("mcp.json");
    let config = editor.map(|server| server.config().to_string());
    fs::write(&mcp, config.as_deref().unwrap_or(r#"{"mcpServers":{}}"#))?;
    command.arg("-p");
    match editor {
        Some(_) => command.args(["--allowedTools", &format!("mcp__{SERVER}")]),
        None => command.args(["--json-schema", task.schema()]),
    };
    command
        .args([
            "--tools",
            "",
            "--no-session-persistence",
            "--disable-slash-commands",
            "--setting-sources",
            "project",
            "--strict-mcp-config",
            "--mcp-config",
        ])
        .arg(&mcp)
        .args(["--system-prompt", if editor.is_some() { TOOLS_SYSTEM } else { task.system() }]);
    if let Some(model) = choice.model {
        command.args(["--model", model]);
    }
    if let Some(effort) = choice.effort {
        command.args(["--effort", effort]);
    }
    Ok(())
}

fn write_images(dir: &Path, images: &[Vec<u8>]) -> std::io::Result<Vec<PathBuf>> {
    images
        .iter()
        .enumerate()
        .map(|(index, bytes)| {
            let path = dir.join(format!("frame-{index}.jpg"));
            fs::write(&path, bytes)?;
            Ok(path)
        })
        .collect()
}

/// Thinking levels go on a command line too, so only known ones pass.
pub(crate) fn clean_effort(effort: Option<String>) -> Result<Option<String>> {
    match effort.as_deref().map(str::trim) {
        None | Some("") => Ok(None),
        Some(level @ ("low" | "medium" | "high" | "xhigh" | "max" | "ultra")) => {
            Ok(Some(level.into()))
        }
        Some(_) => Err("Choose a valid thinking level.".into()),
    }
}

/// Model names go on a command line, so they may not look like options.
pub(crate) fn clean_model(model: Option<String>) -> Result<Option<String>> {
    let Some(model) = model
        .map(|text| text.trim().to_owned())
        .filter(|text| !text.is_empty())
    else {
        return Ok(None);
    };
    let valid = model.len() <= 120
        && !model.starts_with('-')
        && model.chars().all(|c| {
            c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '/' | '#' | '@' | '+' | '-')
        });
    if valid {
        Ok(Some(model))
    } else {
        Err("Choose a valid model name.".into())
    }
}

#[tauri::command]
pub async fn run_agent_search(
    app: AppHandle,
    provider: Provider,
    model: Option<String>,
    effort: Option<String>,
    prompt: String,
    task: Task,
    owner: Option<String>,
) -> Result<String> {
    if prompt.trim().is_empty() || prompt.len() > MAX_PROMPT {
        return Err("The transcript is empty or too long to send.".into());
    }
    let model = clean_model(model)?;
    let effort = clean_effort(effort)?;
    if let Some(owner) = owner {
        if owner.is_empty() || owner.len() > 96 {
            return Err("Invalid edit request.".into());
        }
        return background(move || {
            let engine = app.state::<AgentEngine>();
            let _guard = engine.0.try_lock().map_err(|_| "Another assistant task is still running.")?;
            let _job = EditJob::claim(owner);
            ask(provider, Choice { model: model.as_deref(), effort: effort.as_deref() }, task, &prompt, &[], SEARCH_TIMEOUT)
                .map_err(Failure::message)
        }).await;
    }
    exclusive(app, move || {
        ask(
            provider,
            Choice { model: model.as_deref(), effort: effort.as_deref() },
            task,
            &prompt,
            &[],
            SEARCH_TIMEOUT,
        )
        .map_err(Failure::message)
    })
    .await
}

#[derive(Serialize, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Health {
    Ready,
    SignedOut,
    Failed,
}

#[derive(Serialize)]
pub struct TestResult {
    health: Health,
    message: Option<String>,
}

fn ping_result(result: std::result::Result<String, Failure>) -> TestResult {
    let (health, message) = match result {
        Ok(raw) if serde_json::from_str::<Value>(&raw).is_ok_and(|v| v.get("clips").is_some()) => {
            (Health::Ready, None)
        }
        Ok(_) => (
            Health::Failed,
            Some("The assistant answered in an unexpected format.".into()),
        ),
        Err(Failure::SignedOut) => (Health::SignedOut, None),
        Err(Failure::Canceled) => (Health::Failed, Some("Canceled.".into())),
        Err(Failure::Failed(text)) => (Health::Failed, Some(text)),
    };
    TestResult { health, message }
}

/// A tiny real call through the whole path. Status commands cannot show
/// whether an assistant will really answer, this can.
#[tauri::command]
pub async fn test_agent(
    app: AppHandle,
    provider: Provider,
    model: Option<String>,
    effort: Option<String>,
) -> Result<TestResult> {
    let model = clean_model(model)?;
    let effort = clean_effort(effort)?;
    exclusive(app, move || {
        Ok(ping_result(ask(
            provider,
            Choice { model: model.as_deref(), effort: effort.as_deref() },
            Task::Clips,
            PING,
            &[],
            TEST_TIMEOUT,
        )))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_lists_keep_only_what_can_be_chosen() {
        let codex = r#"{"models":[{"slug":"gpt-a","display_name":"GPT A","visibility":"list","supported_reasoning_levels":[{"effort":"low"},{"effort":"persistent"},{"effort":"high"}]},{"slug":"hidden","visibility":"hide"},{"slug":"--bad","visibility":"list"}]}"#;
        assert_eq!(
            codex_models(codex),
            vec![AgentModel { id: "gpt-a".into(), name: "GPT A".into(), efforts: vec!["low".into(), "high".into()] }]
        );
        assert!(codex_models("not json").is_empty());
        assert_eq!(opencode_models("free/one\nA heading\n").len(), 1);
        assert!(clean_effort(Some("--x".into())).is_err());
        assert_eq!(clean_effort(Some("".into())), Ok(None));
    }

    fn done(success: bool, stdout: &str, stderr: &str) -> Captured {
        Captured {
            success,
            stopped: Stop::Finished,
            stdout: stdout.into(),
            stderr: stderr.into(),
        }
    }

    #[test]
    fn claude_expired_login_is_reported_as_signed_out() {
        let out = done(
            false,
            r#"{"type":"result","is_error":true,"api_error_status":401,"result":"Failed to authenticate. API Error: 401 {\"error\":{\"message\":\"OAuth access token is invalid.\"}}"}"#,
            "",
        );
        assert_eq!(claude_outcome(&out), Err(Failure::SignedOut));
    }

    #[test]
    fn claude_answer_comes_from_structured_output_not_result() {
        let out = done(
            true,
            r#"{"type":"result","is_error":false,"result":"","structured_output":{"clips":[{"start":2,"end":4,"score":8,"reason":"Funny"}]}}"#,
            "",
        );
        let answer: Value = serde_json::from_str(&claude_outcome(&out).unwrap()).unwrap();
        assert_eq!(answer["clips"][0]["end"], 4);
        let missing = done(
            true,
            r#"{"type":"result","is_error":false,"result":"hello"}"#,
            "",
        );
        assert!(matches!(claude_outcome(&missing), Err(Failure::Failed(_))));
        let other = done(
            false,
            r#"{"is_error":true,"api_error_status":529,"result":"Overloaded"}"#,
            "",
        );
        assert_eq!(
            claude_outcome(&other),
            Err(Failure::Failed("Overloaded".into()))
        );
    }

    #[test]
    fn codex_ignores_plugin_noise_and_detects_sign_out() {
        let noise = "2026 ERROR rmcp::transport::worker: AuthRequired(...)\n";
        let ok = done(true, "", noise);
        assert_eq!(
            codex_outcome(Some("{\"clips\":[]}\n".into()), &ok),
            Ok("{\"clips\":[]}".into())
        );
        let out = done(false, "", &format!("{noise}ERROR: 401 Unauthorized"));
        assert_eq!(codex_outcome(None, &out), Err(Failure::SignedOut));
        let broken = done(false, "", &format!("{noise}stream disconnected"));
        assert_eq!(
            codex_outcome(None, &broken),
            Err(Failure::Failed("stream disconnected".into()))
        );
    }

    #[test]
    fn opencode_text_events_are_joined_and_errors_are_explained() {
        let events = concat!(
            "{\"type\":\"step_start\"}\n",
            "{\"type\":\"text\",\"part\":{\"text\":\"```json\\n{\\\"clips\\\":[{\\\"start\\\":1,\"}}\n",
            "{\"type\":\"text\",\"part\":{\"text\":\"\\\"end\\\":2,\\\"score\\\":5,\\\"reason\\\":\\\"x\\\"}]}\\n```\"}}\n",
        );
        let answer: Value =
            serde_json::from_str(&opencode_outcome(&done(true, events, "")).unwrap()).unwrap();
        assert_eq!(answer["clips"][0]["end"], 2);
        let limit = "{\"type\":\"error\",\"error\":{\"message\":\"Free usage limit reached. Connect a provider.\"}}\n";
        assert_eq!(
            opencode_outcome(&done(false, limit, "")),
            Err(Failure::Failed(
                "Free usage limit reached. Connect a provider.".into()
            ))
        );
        let none =
            "{\"type\":\"error\",\"error\":{\"message\":\"No model is available for session\"}}\n";
        assert_eq!(
            opencode_outcome(&done(false, none, "")),
            Err(Failure::SignedOut)
        );
    }

    #[test]
    fn stopped_runs_are_never_treated_as_answers() {
        let mut out = done(false, "", "");
        out.stopped = Stop::Canceled;
        assert_eq!(claude_outcome(&out), Err(Failure::Canceled));
        out.stopped = Stop::TimedOut;
        assert!(matches!(opencode_outcome(&out), Err(Failure::Failed(_))));
    }

    #[test]
    fn sign_in_state_is_read_from_each_tools_status_output() {
        assert_eq!(
            classify_signin(
                Provider::Claude,
                &done(true, "{\n \"loggedIn\": true\n}", "")
            ),
            Signin::In
        );
        assert_eq!(
            classify_signin(Provider::Claude, &done(false, "{\"loggedIn\": false}", "")),
            Signin::Out
        );
        assert_eq!(
            classify_signin(Provider::Claude, &done(true, "oops", "")),
            Signin::Unknown
        );
        assert_eq!(
            classify_signin(Provider::Codex, &done(true, "", "Logged in using ChatGPT")),
            Signin::In
        );
        assert_eq!(
            classify_signin(Provider::Codex, &done(false, "", "Not logged in")),
            Signin::Out
        );
        let listed = "\u{1b}[90mOpenAI\u{1b}[39m  OAuth  stored\n";
        assert_eq!(
            classify_signin(Provider::Opencode, &done(true, listed, "")),
            Signin::In
        );
        assert_eq!(
            classify_signin(Provider::Opencode, &done(true, "No credentials\n", "")),
            Signin::Out
        );
        let mut timed_out = done(true, "{\"loggedIn\": true}", "");
        timed_out.stopped = Stop::TimedOut;
        assert_eq!(
            classify_signin(Provider::Claude, &timed_out),
            Signin::Unknown
        );
    }

    #[test]
    fn replies_wrapped_in_prose_still_yield_json() {
        assert_eq!(
            extract_json("Sure!\n```json\n{\"a\":1}\n```"),
            Some("{\"a\":1}".into())
        );
        assert_eq!(extract_json("no json here"), None);
        assert_eq!(extract_json("{broken"), None);
    }

    #[test]
    fn only_https_links_to_assistant_sites_may_open() {
        assert!(allowed_url(
            "https://claude.com/cai/oauth/authorize?code=true&state=a"
        ));
        assert!(allowed_url("https://auth.openai.com/oauth/authorize?x=1"));
        assert!(allowed_url("https://opencode.ai"));
        assert!(allowed_url(
            "https://github.com/ritechoice23/minividcut/releases/latest"
        ));
        assert!(!allowed_url("https://github.com.evil.test/x"));
        assert!(!allowed_url("https://notgithub.com/x"));
        assert!(!allowed_url("http://claude.com/"));
        assert!(!allowed_url("https://claude.com.evil.test/"));
        assert!(!allowed_url("https://evil.test/?u=https://claude.com"));
        assert!(!allowed_url("https://claude.com@evil.test/"));
        assert!(!allowed_url("https://evilclaude.com/"));
        assert!(!allowed_url("https://claude.com:abc/"));
        assert!(!allowed_url("https://claude.com/ x"));
        assert!(!allowed_url("file:///c:/windows/system32/calc.exe"));
        assert!(!allowed_url("javascript:alert(1)"));
    }

    #[test]
    fn sign_in_addresses_are_found_in_tool_output() {
        assert_eq!(
            find_url("If the browser didn't open, visit: https://claude.com/cai/oauth/authorize?code=true&x=1"),
            Some("https://claude.com/cai/oauth/authorize?code=true&x=1".into())
        );
        assert_eq!(
            find_url("https://auth.openai.com/a?b=1.\n"),
            Some("https://auth.openai.com/a?b=1".into())
        );
        assert_eq!(find_url("Opening browser to sign in…"), None);
        assert_eq!(find_url("https://"), None);
    }

    #[cfg(unix)]
    #[test]
    fn programs_are_found_when_they_are_executable() {
        use std::os::unix::fs::PermissionsExt;
        let first = tempfile::tempdir().unwrap();
        let second = tempfile::tempdir().unwrap();
        let plain = first.path().join("codex");
        fs::write(&plain, "").unwrap();
        fs::set_permissions(&plain, fs::Permissions::from_mode(0o644)).unwrap();
        let tool = second.path().join("codex");
        fs::write(&tool, "").unwrap();
        fs::set_permissions(&tool, fs::Permissions::from_mode(0o755)).unwrap();
        let dirs = [first.path().to_path_buf(), second.path().to_path_buf()];
        assert_eq!(find_in(&dirs, "codex"), Some(tool));
        assert_eq!(find_in(&dirs, "claude"), None);
    }

    #[cfg(windows)]
    #[test]
    fn programs_are_found_including_windows_shims() {
        let first = tempfile::tempdir().unwrap();
        let second = tempfile::tempdir().unwrap();
        fs::write(second.path().join("codex.cmd"), "").unwrap();
        fs::write(second.path().join("claude.exe"), "").unwrap();
        fs::write(second.path().join("claude.cmd"), "").unwrap();
        let dirs = [first.path().to_path_buf(), second.path().to_path_buf()];
        assert_eq!(
            find_in(&dirs, "codex"),
            Some(second.path().join("codex.cmd"))
        );
        assert_eq!(
            find_in(&dirs, "claude"),
            Some(second.path().join("claude.exe"))
        );
        assert_eq!(find_in(&dirs, "opencode"), None);
    }

    #[test]
    fn model_names_cannot_be_mistaken_for_options() {
        assert_eq!(clean_model(None), Ok(None));
        assert_eq!(clean_model(Some("  ".into())), Ok(None));
        assert_eq!(
            clean_model(Some(" openai/gpt-5#high ".into())),
            Ok(Some("openai/gpt-5#high".into()))
        );
        assert!(clean_model(Some("--auto".into())).is_err());
        assert!(clean_model(Some("a b".into())).is_err());
        assert!(clean_model(Some("x".repeat(121))).is_err());
    }

    #[test]
    fn each_task_asks_for_its_own_shape_of_answer() {
        let titles: Value = serde_json::from_str(Task::Titles.schema()).unwrap();
        assert_eq!(titles["required"][0], "titles");
        assert_eq!(
            titles["properties"]["titles"]["items"]["required"]
                .as_array()
                .unwrap()
                .len(),
            3
        );
        let clips: Value = serde_json::from_str(Task::Clips.schema()).unwrap();
        assert_eq!(clips["required"][0], "clips");
        let edit: Value = serde_json::from_str(Task::Edit.schema()).unwrap();
        assert_eq!(edit["required"].as_array().unwrap().len(), 2);
        assert_eq!(edit["properties"]["hook"]["required"].as_array().unwrap().len(), 3);
        assert_eq!(
            edit["properties"]["cuts"]["items"]["required"].as_array().unwrap().len(),
            3
        );
        let assist: Value = serde_json::from_str(Task::Assist.schema()).unwrap();
        assert_eq!(assist["required"].as_array().unwrap().len(), 2);
        let ops = assist["properties"]["ops"]["items"]["anyOf"].as_array().unwrap();
        assert_eq!(ops.len(), 7);
        for op in ops {
            // Codex refuses an open object or an optional property.
            assert_eq!(op["additionalProperties"], false);
            assert_eq!(op["required"].as_array().unwrap().len(), op["properties"].as_object().unwrap().len());
        }
        assert_eq!(ops[0]["properties"]["op"]["enum"][0], "action");
        assert!(Task::Assist.system().contains("video editor"));
    }

    #[test]
    fn built_in_configuration_is_valid_json_and_denies_everything() {
        let schema: Value = serde_json::from_str(SCHEMA).unwrap();
        assert_eq!(
            schema["properties"]["clips"]["items"]["required"]
                .as_array()
                .unwrap()
                .len(),
            4
        );
        let config: Value = serde_json::from_str(&opencode_config(EDIT_SYSTEM)).unwrap();
        let rules = &config["agents"][OPENCODE_AGENT]["permissions"];
        assert_eq!(rules.as_array().unwrap().len(), 1);
        assert_eq!(rules[0]["effect"], "deny");
        assert_eq!(rules[0]["action"], "*");
    }

    /// A shell command that echoes its input, and one that waits for `seconds`.
    #[cfg(windows)]
    fn echo_command() -> Command {
        let shell = std::env::var_os("ComSpec").unwrap_or_else(|| "cmd.exe".into());
        let mut command = base_command(shell);
        command.args(["/d", "/c", "more"]);
        command
    }

    #[cfg(windows)]
    fn waiting_command(seconds: u32) -> Command {
        let shell = std::env::var_os("ComSpec").unwrap_or_else(|| "cmd.exe".into());
        let mut command = base_command(shell);
        command.args(["/d", "/c", &format!("ping -n {seconds} 127.0.0.1 >nul")]);
        command
    }

    #[cfg(unix)]
    #[test]
    fn tools_installed_with_a_node_version_manager_are_found_and_find_node() {
        use std::os::unix::fs::PermissionsExt;
        let home = tempfile::tempdir().unwrap();
        for version in ["v9.11.0", "v22.4.1", "v22.10.0"] {
            let bin = home.path().join(".nvm/versions/node").join(version).join("bin");
            fs::create_dir_all(&bin).unwrap();
            fs::write(bin.join("codex"), "#!/usr/bin/env node\n").unwrap();
            fs::set_permissions(bin.join("codex"), fs::Permissions::from_mode(0o755)).unwrap();
        }
        let dirs = node_dirs(home.path());
        assert!(find_in(&dirs, "codex").unwrap().ends_with("v22.10.0/bin/codex"), "the newest one");
        // What a tool is started with is where it was looked for.
        let command = base_command("codex");
        let path = command.get_envs().find(|(name, _)| *name == "PATH").and_then(|(_, value)| value).unwrap();
        let given: Vec<PathBuf> = std::env::split_paths(path).collect();
        assert!(given.contains(&PathBuf::from("/opt/homebrew/bin")) && given.contains(&PathBuf::from("/usr/bin")));
    }

    #[cfg(unix)]
    fn echo_command() -> Command {
        let mut command = base_command("/bin/sh");
        command.args(["-c", "cat"]);
        command
    }

    #[cfg(unix)]
    fn waiting_command(seconds: u32) -> Command {
        let mut command = base_command("/bin/sh");
        command.args(["-c", &format!("sleep {seconds}")]);
        command
    }

    #[test]
    fn a_finished_command_is_captured_and_a_slow_one_is_stopped() {
        let mut quick = echo_command();
        let out = run(
            &mut quick,
            Some(b"hello transcript\r\n".to_vec()),
            Duration::from_secs(20),
            None,
            false,
        )
        .unwrap();
        assert!(out.success && out.stdout.contains("hello transcript"));
        let mut slow = waiting_command(30);
        let started = Instant::now();
        let out = run(&mut slow, None, Duration::from_millis(400), None, false).unwrap();
        assert_eq!(out.stopped, Stop::TimedOut);
        assert!(started.elapsed() < Duration::from_secs(10));
    }

    /// `CANCEL` and `EDIT_OWNER` are one per process, so the tests that move
    /// them take turns rather than reading each other's state.
    static CANCEL_TESTS: Mutex<()> = Mutex::new(());
    fn cancellation_turn() -> std::sync::MutexGuard<'static, ()> {
        CANCEL_TESTS.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    #[test]
    fn stopping_a_job_kills_the_whole_process_tree_promptly() {
        let _turn = cancellation_turn();
        let mut slow = waiting_command(60);
        CANCEL.store(false, Ordering::SeqCst);
        let stopper = thread::spawn(|| {
            thread::sleep(Duration::from_millis(400));
            cancel_agent_job();
            // Time the kill from the moment it was asked for. Measuring from the
            // start would also be timing the spawn, which a busy machine drags out
            // and which says nothing about how fast cancelling works.
            Instant::now()
        });
        let out = run(&mut slow, None, Duration::from_secs(60), None, true).unwrap();
        let asked = stopper.join().unwrap();
        CANCEL.store(false, Ordering::SeqCst);
        assert_eq!(out.stopped, Stop::Canceled);
        assert!(!out.success);
        assert!(asked.elapsed() < Duration::from_secs(10), "the kill took {:?}", asked.elapsed());
        assert_eq!(ACTIVE_PID.load(Ordering::SeqCst), 0);
        assert_eq!(claude_outcome(&out), Err(Failure::Canceled));
    }

    /// A tool that is busy starting others when it is stopped: none of them may live on.
    #[cfg(windows)]
    #[test]
    fn a_process_started_while_the_tree_is_stopped_does_not_survive() {
        for moment in [20, 60, 120] {
            let mut command = base_command(std::env::var_os("ComSpec").unwrap_or_else(|| "cmd.exe".into()));
            command.raw_arg("/d /c for /l %i in (1,1,25) do @start /b ping -n 30 127.0.0.1 >nul");
            let mut child = command
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::piped())
                .spawn()
                .unwrap();
            let tree = ProcessTree::of(&child);
            let mut stderr = child.stderr.take().unwrap();
            thread::sleep(Duration::from_millis(moment));
            let asked = Instant::now();
            tree.kill(&mut child);
            child.wait().unwrap();
            // The pipe closes only when the last process holding it is gone.
            stderr.read_to_end(&mut Vec::new()).unwrap();
            assert!(asked.elapsed() < Duration::from_secs(10), "something lived on for {:?}", asked.elapsed());
        }
    }

    #[test]
    fn only_the_owner_of_a_running_edit_job_can_stop_it() {
        let _turn = cancellation_turn();
        CANCEL.store(false, Ordering::SeqCst);
        {
            let _job = EditJob::claim("edit-a".into());
            // Clip search must not reach for an edit job's process.
            cancel_agent_job();
            assert!(!CANCEL.load(Ordering::SeqCst));
            // Neither may an older edit job that has already been dropped.
            cancel_edit_agent("edit-b".into());
            assert!(!CANCEL.load(Ordering::SeqCst));
            cancel_edit_agent("edit-a".into());
            assert!(CANCEL.load(Ordering::SeqCst));
        }
        // The job is over, so clip search owns cancellation again.
        CANCEL.store(false, Ordering::SeqCst);
        cancel_agent_job();
        assert!(CANCEL.load(Ordering::SeqCst));
        CANCEL.store(false, Ordering::SeqCst);
    }

    #[test]
    fn a_job_that_panics_hands_cancellation_back() {
        let _turn = cancellation_turn();
        CANCEL.store(false, Ordering::SeqCst);
        let panicked = thread::spawn(|| {
            let _job = EditJob::claim("edit-c".into());
            panic!("the assistant fell over");
        })
        .join();
        assert!(panicked.is_err());
        assert_eq!(edit_owner(), None);
        cancel_agent_job();
        assert!(CANCEL.load(Ordering::SeqCst));
        CANCEL.store(false, Ordering::SeqCst);
    }

    #[cfg(unix)]
    #[test]
    fn console_sign_in_quotes_every_word_for_the_shell() {
        let script = console_script(Path::new("/opt/it's here/opencode"), &["auth", "login"]);
        assert_eq!(script, r#"'/opt/it'\''s here/opencode' 'auth' 'login'"#);
    }

    #[cfg(windows)]
    #[test]
    fn console_sign_in_opens_a_titled_window_and_quotes_the_path() {
        let line = console_line(
            "OpenCode",
            Path::new(r"C:\Program Files\nodejs\opencode.cmd"),
            &["auth", "login"],
        );
        assert_eq!(
            line,
            r#"/d /c start "OpenCode sign-in" "C:\Program Files\nodejs\opencode.cmd" auth login"#
        );
        assert!(!line.contains("/wait"));
    }

    /// The app always names a Claude model; left out, the computer's own default may need credits.
    fn live_choice(provider: Provider) -> Choice<'static> {
        match provider {
            Provider::Claude => Choice { model: Some("claude-sonnet-5-6"), effort: Some("low") },
            _ => Choice::default(),
        }
    }

    fn live(provider: Provider) {
        let result = ping_result(ask(
            provider,
            live_choice(provider),
            Task::Clips,
            PING,
            &[],
            Duration::from_secs(150),
        ));
        assert_eq!(result.health, Health::Ready, "{:?}", result.message);
    }

    #[test]
    #[ignore = "requires Claude Code signed in; sends one tiny request"]
    fn live_claude_writes_a_title() {
        let prompt = "Write one title for the clip below: 3 to 8 words, Title Case. Respond with JSON only, in this shape: {\"titles\":[{\"id\":0,\"title\":\"\"}]}

Transcript:
If your bread keeps coming out dense you are probably not letting it rise long enough. Give it a warm spot and double the time.";
        let raw = ask(
            Provider::Claude,
            live_choice(Provider::Claude),
            Task::Titles,
            prompt,
            &[],
            Duration::from_secs(150),
        )
        .unwrap();
        let value: Value = serde_json::from_str(&raw).unwrap();
        let title = value["titles"][0]["title"].as_str().unwrap();
        eprintln!("TITLE: {title}");
        assert!(title.split_whitespace().count() >= 2);
    }

    #[test]
    #[ignore = "requires Claude Code signed in; sends one tiny request"]
    fn live_claude() {
        live(Provider::Claude);
    }

    #[test]
    #[ignore = "requires Codex signed in; sends one tiny request"]
    fn live_codex() {
        live(Provider::Codex);
    }

    #[test]
    #[ignore = "requires OpenCode with a connected provider; sends one tiny request"]
    fn live_opencode() {
        let model = std::env::var("MINIVIDCUT_TEST_OPENCODE_MODEL").ok();
        let result = ping_result(ask(
            Provider::Opencode,
            Choice { model: model.as_deref(), effort: None },
            Task::Clips,
            PING,
            &[],
            Duration::from_secs(150),
        ));
        assert_eq!(result.health, Health::Ready, "{:?}", result.message);
    }
}
