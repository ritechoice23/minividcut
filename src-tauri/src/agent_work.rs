//! Codex and OpenCode at work in the editor. Unlike Claude Code they are started for each
//! message and end with their answer. They get the editor's tools and nothing else: no
//! shell, no web, no files, none of the user's own servers.
use std::{
    fs,
    io::{BufRead, BufReader, Read, Write},
    path::Path,
    process::{Command, Stdio},
    sync::{atomic::Ordering, mpsc, Arc, Mutex},
    thread,
    time::{Duration, Instant},
};

use serde_json::{json, Value};

use crate::agent_session::{AgentEvent, Calls, NO_TOOLS, WORK_TIMEOUT};
use crate::agent_tools::{ToolServer, ANSWER_WAIT, SERVER};
use crate::agents::{
    base_command, find_program, looks_signed_out, short, Choice, Failure, ProcessTree, Provider, CANCEL, OPENCODE_AGENT, SEARCH_TIMEOUT,
    TOOLS_SYSTEM,
};

/// Everything Codex can do besides answering and using the tools it is given. A version that
/// does not know one of these refuses to start, and the request is then answered in one go.
const CODEX_OFF: [&str; 13] = [
    "shell_tool", "unified_exec", "view_image", "apps", "plugins", "browser_use", "computer_use", "multi_agent",
    "image_generation", "goals", "memories", "hooks", "tool_suggest",
];
const TOKEN: &str = "MINIVIDCUT_EDITOR_TOKEN";

fn codex_args(command: &mut Command, server: &ToolServer, choice: Choice) {
    command.args([
        "exec", "--json", "--ephemeral", "--skip-git-repo-check", "-s", "read-only", "--ignore-user-config", "--ignore-rules",
    ]);
    for feature in CODEX_OFF {
        command.args(["--disable", feature]);
    }
    for setting in [
        "web_search='disabled'".to_string(),
        "approval_policy='never'".to_string(),
        format!("mcp_servers.{SERVER}.url='{}'", server.url()),
        // The secret itself stays off the command line, where other programs could read it.
        format!("mcp_servers.{SERVER}.bearer_token_env_var='{TOKEN}'"),
        format!("mcp_servers.{SERVER}.default_tools_approval_mode='approve'"),
        format!("mcp_servers.{SERVER}.tool_timeout_sec={}", ANSWER_WAIT.as_secs() + 10),
    ] {
        command.arg("-c").arg(setting);
    }
    if let Some(effort) = choice.effort {
        command.arg("-c").arg(format!("model_reasoning_effort={effort}"));
    }
    if let Some(model) = choice.model {
        command.args(["-m", model]);
    }
    command.arg("-").env(TOKEN, server.secret());
}

fn opencode_args(command: &mut Command, dir: &Path, server: &ToolServer, choice: Choice) -> std::io::Result<()> {
    let config = json!({
        "$schema": "https://opencode.ai/config.json",
        "agents": { OPENCODE_AGENT: {
            "description": "Edits a video",
            "mode": "primary",
            "system": TOOLS_SYSTEM,
            "permissions": [
                { "action": "*", "resource": "*", "effect": "deny" },
                { "action": format!("{SERVER}_*"), "resource": "*", "effect": "allow" },
            ],
        } },
        "mcp": { "servers": { SERVER: {
            "type": "remote",
            "url": server.url(),
            "headers": { "Authorization": format!("Bearer {}", server.secret()) },
            "oauth": false,
        } } },
    });
    fs::write(dir.join("opencode.json"), config.to_string())?;
    command.args(["run", "--standalone", "--format", "json", "--agent", OPENCODE_AGENT]);
    if let Some(model) = choice.model {
        command.args(["--model", model]);
    }
    Ok(())
}

/// What one line of output means.
#[derive(Debug, PartialEq)]
enum Heard {
    Said(String),
    Thought(String),
    Failed(String),
    Nothing,
}

fn hear(line: &str) -> Heard {
    let Ok(value) = serde_json::from_str::<Value>(line) else {
        return Heard::Nothing;
    };
    let text = |path: &str| value.pointer(path).and_then(Value::as_str).map(str::to_owned);
    match value["type"].as_str() {
        // Codex.
        Some("item.completed") => match (value.pointer("/item/type").and_then(Value::as_str), text("/item/text")) {
            (Some("agent_message"), Some(said)) => Heard::Said(said),
            (Some("reasoning"), Some(thought)) => Heard::Thought(thought),
            _ => Heard::Nothing,
        },
        Some("turn.failed") => Heard::Failed(text("/error/message").unwrap_or_default()),
        // OpenCode. Codex uses "error" too, for trouble it may still get over.
        Some("text") => text("/part/text").map_or(Heard::Nothing, Heard::Said),
        Some("reasoning") => text("/part/text").map_or(Heard::Nothing, Heard::Thought),
        Some("error") if value.get("error").is_some() => Heard::Failed(text("/error/message").unwrap_or_default()),
        _ => Heard::Nothing,
    }
}

pub(crate) fn work(
    provider: Provider,
    choice: Choice,
    tools: &Value,
    prompt: &str,
    report: &dyn Fn(AgentEvent),
    calls: &Calls,
) -> Result<String, Failure> {
    let failed = |error: std::io::Error| Failure::Failed(error.to_string());
    let path = find_program(provider).ok_or_else(|| Failure::Failed(format!("{} isn’t installed.", provider.name())))?;
    let folder = tempfile::tempdir().map_err(failed)?;
    let server = ToolServer::open(tools.clone()).map_err(failed)?;
    let mut command = base_command(&path);
    command.current_dir(folder.path()).env("PWD", folder.path()).env_remove("OLDPWD");
    let prompt = match provider {
        Provider::Codex => {
            codex_args(&mut command, &server, choice);
            // It has no setting for this that leaves its own instructions alone.
            format!("{TOOLS_SYSTEM} Your tools belong to the server “{SERVER}”. If they are not listed yet, search for them first.\n\n{prompt}")
        }
        _ => {
            opencode_args(&mut command, folder.path(), &server, choice).map_err(failed)?;
            prompt.to_owned()
        }
    };
    let _attending = server.attend(calls());
    converse(command, prompt, &server, provider, report)
}

fn converse(
    mut command: Command,
    prompt: String,
    server: &ToolServer,
    provider: Provider,
    report: &dyn Fn(AgentEvent),
) -> Result<String, Failure> {
    let failed = |error: std::io::Error| Failure::Failed(error.to_string());
    let mut child = command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(failed)?;
    let tree = ProcessTree::of(&child);
    if let Some(mut stdin) = child.stdin.take() {
        // Written apart: a long prompt can fill the pipe before anything is read.
        thread::spawn(move || stdin.write_all(prompt.as_bytes()));
    }
    let (sender, lines) = mpsc::channel();
    if let Some(stdout) = child.stdout.take() {
        thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if sender.send(line).is_err() {
                    break;
                }
            }
        });
    }
    let errors = Arc::new(Mutex::new(String::new()));
    let reading = child.stderr.take().map(|mut stderr| {
        let sink = errors.clone();
        thread::spawn(move || {
            let mut piece = [0u8; 4096];
            while let Ok(count @ 1..) = stderr.read(&mut piece) {
                let mut kept = sink.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
                if kept.len() < 64_000 {
                    kept.push_str(&String::from_utf8_lossy(&piece[..count]));
                }
            }
        })
    });
    let deadline = Instant::now() + WORK_TIMEOUT;
    let mut last = Instant::now();
    let (mut answer, mut problem) = (String::new(), None);
    let stopped = loop {
        if CANCEL.load(Ordering::SeqCst) {
            break Some(Failure::Canceled);
        }
        if Instant::now() >= deadline || (last.elapsed() >= SEARCH_TIMEOUT && server.quiet() >= SEARCH_TIMEOUT) {
            break Some(Failure::Failed("The assistant took too long to answer. Try again.".into()));
        }
        let line = match lines.recv_timeout(Duration::from_millis(40)) {
            Ok(line) => line,
            Err(mpsc::RecvTimeoutError::Timeout) => continue,
            Err(mpsc::RecvTimeoutError::Disconnected) => break None,
        };
        last = Instant::now();
        match hear(&line) {
            // Each piece is a whole message, and the last one is the answer.
            Heard::Said(text) => {
                report(AgentEvent::Restart);
                report(AgentEvent::Text { text: text.clone() });
                answer = text;
            }
            Heard::Thought(text) => report(AgentEvent::Thought { text: format!("{text}\n\n") }),
            Heard::Failed(why) => problem = Some(why),
            Heard::Nothing => {}
        }
    };
    if stopped.is_some() {
        if matches!(child.try_wait(), Ok(None)) {
            tree.kill(&mut child);
        }
        let _ = child.wait();
        return Err(stopped.unwrap_or(Failure::Canceled));
    }
    let _ = child.wait();
    if let Some(reading) = reading {
        let _ = reading.join();
    }
    let errors = errors.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).clone();
    outcome(provider, answer, problem, &errors, server.listed())
}

fn outcome(provider: Provider, answer: String, problem: Option<String>, errors: &str, listed: bool) -> Result<String, Failure> {
    let detail = problem.clone().filter(|text| !text.is_empty()).unwrap_or_else(|| short(errors));
    if looks_signed_out(&detail) {
        return Err(Failure::SignedOut);
    }
    // It never asked what the tools are, so whatever it said was not said about the edit.
    if !listed {
        return Err(Failure::Failed(NO_TOOLS.into()));
    }
    if problem.is_none() && !answer.trim().is_empty() {
        return Ok(answer.trim().to_owned());
    }
    Err(Failure::Failed(if detail.is_empty() { format!("{} didn’t return an answer.", provider.name()) } else { detail }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn both_ways_of_reporting_are_understood() {
        let said = |text: &str| Heard::Said(text.into());
        assert_eq!(hear(r#"{"type":"item.completed","item":{"type":"agent_message","text":"Done."}}"#), said("Done."));
        assert_eq!(hear(r#"{"type":"text","part":{"type":"text","text":"Done."}}"#), said("Done."));
        assert_eq!(hear(r#"{"type":"item.completed","item":{"type":"reasoning","text":"Hm"}}"#), Heard::Thought("Hm".into()));
        assert_eq!(hear(r#"{"type":"turn.failed","error":{"message":"limit"}}"#), Heard::Failed("limit".into()));
        assert_eq!(hear(r#"{"type":"error","error":{"message":"limit"}}"#), Heard::Failed("limit".into()));
        assert_eq!(hear(r#"{"type":"error","message":"Reconnecting 1/5"}"#), Heard::Nothing);
        assert_eq!(hear("not json"), Heard::Nothing);
    }

    #[test]
    fn an_answer_without_the_tools_does_not_count() {
        let result = |answer: &str, problem: Option<&str>, errors: &str, listed| {
            outcome(Provider::Codex, answer.into(), problem.map(str::to_owned), errors, listed).map_err(Failure::message)
        };
        assert_eq!(result("Done. ", None, "", true), Ok("Done.".into()));
        assert_eq!(result("Done.", None, "", false), Err(NO_TOOLS.into()));
        assert_eq!(result("", None, "Unknown feature flag: view_image", false), Err(NO_TOOLS.into()));
        assert_eq!(result("Half", Some("You’ve hit your usage limit."), "", true), Err("You’ve hit your usage limit.".into()));
    }

    #[test]
    fn codex_is_started_with_nothing_but_the_editors_tools() {
        let server = ToolServer::open(json!([])).unwrap();
        let mut command = Command::new("codex");
        codex_args(&mut command, &server, Choice { model: Some("gpt-5.5"), effort: Some("low") });
        let args: Vec<String> = command.get_args().map(|arg| arg.to_string_lossy().into_owned()).collect();
        for off in ["shell_tool", "view_image", "apps", "browser_use"] {
            assert!(args.windows(2).any(|pair| pair == ["--disable", off]), "{off}");
        }
        assert!(args.windows(2).any(|pair| pair == ["-s", "read-only"]));
        assert!(!args.iter().any(|arg| arg.contains(server.secret())), "the secret is on the command line");
    }
}
