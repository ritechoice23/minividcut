//! A short list of what went wrong, kept in one small file on this computer. The person can copy
//! it, or read it in the feedback dialog and send it. It never leaves by itself.
use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::Manager;

const FILE: &str = "problems.log";
/// The file starts afresh past this, keeping the one before it.
const MAX_BYTES: u64 = 256 * 1024;
const MAX_ENTRY: usize = 4000;
/// How much of the end is handed over for a report.
const SHOWN: usize = 12_000;

struct Log {
    file: PathBuf,
    home: Option<String>,
    writing: Mutex<()>,
}

static LOG: OnceLock<Log> = OnceLock::new();

/// Starts the list, and notes any panic in it before the usual handling.
pub(crate) fn install(app: &tauri::AppHandle) {
    let Ok(folder) = app.path().app_log_dir() else { return };
    let home = app.path().home_dir().ok().map(|home| home.to_string_lossy().into_owned());
    if LOG.set(Log { file: folder.join(FILE), home, writing: Mutex::new(()) }).is_err() {
        return;
    }
    let usual = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        note("app", &info.to_string());
        usual(info);
    }));
}

/// Adds one problem. Failing to write it is never a problem of its own.
pub(crate) fn note(area: &str, text: &str) {
    if let Some(log) = LOG.get() {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |time| time.as_secs());
        let _ = log.add(now, area, text);
    }
}

impl Log {
    fn add(&self, now: u64, area: &str, text: &str) -> std::io::Result<()> {
        // A panic while writing must not stop later problems from being noted.
        let _one = self.writing.lock().unwrap_or_else(|broken| broken.into_inner());
        if let Some(folder) = self.file.parent() {
            fs::create_dir_all(folder)?;
        }
        if fs::metadata(&self.file).is_ok_and(|data| data.len() > MAX_BYTES) {
            fs::rename(&self.file, self.file.with_extension("old.log"))?;
        }
        let area: String = area.chars().filter(|letter| !letter.is_control()).take(40).collect();
        let mut text: String = hide_home(text, self.home.as_deref()).chars().take(MAX_ENTRY).collect();
        // Every line after the first is indented, so an entry cannot pass for another one.
        text = text.trim().replace('\r', "").replace('\n', "\n    ");
        let mut file = OpenOptions::new().create(true).append(true).open(&self.file)?;
        writeln!(file, "{} [{area}] {text}", utc(now))
    }
}

/// The home folder holds the person's name.
fn hide_home(text: &str, home: Option<&str>) -> String {
    match home.filter(|home| home.len() > 3) {
        // The second form is how a Windows path looks inside quoted text.
        Some(home) => text.replace(home, "~").replace(&home.replace('\\', "\\\\"), "~").replace(&home.replace('\\', "/"), "~"),
        None => text.to_string(),
    }
}

/// Seconds since 1970 as a date and time.
fn utc(seconds: u64) -> String {
    let (days, rest) = (seconds / 86_400, seconds % 86_400);
    // Days are counted from 1 March 0000, so a leap day is the last of its year.
    let z = days + 719_468;
    let era = z / 146_097;
    let day = z % 146_097;
    let year = (day - day / 1460 + day / 36_524 - day / 146_096) / 365;
    let of_year = day - (365 * year + year / 4 - year / 100);
    let part = (5 * of_year + 2) / 153;
    let month = if part < 10 { part + 3 } else { part - 9 };
    let year = year + era * 400 + u64::from(month <= 2);
    format!("{year:04}-{month:02}-{:02} {:02}:{:02}:{:02}Z", of_year - (153 * part + 2) / 5 + 1, rest / 3600, rest / 60 % 60, rest % 60)
}

/// The end of the file, from the start of a line.
fn ending(file: &Path) -> String {
    let text = fs::read(file).map(|bytes| String::from_utf8_lossy(&bytes).into_owned()).unwrap_or_default();
    if text.len() <= SHOWN {
        return text;
    }
    let mut from = text.len() - SHOWN;
    while !text.is_char_boundary(from) {
        from += 1;
    }
    text[from..].split_once('\n').map_or(String::new(), |(_, rest)| rest.to_string())
}

/// Notes a problem the window ran into.
#[tauri::command]
pub async fn problem_note(area: String, text: String) {
    note(&area, &text);
}

/// The version, the system and the latest problems, ready to paste into a report.
#[tauri::command]
pub async fn problem_log(app: tauri::AppHandle) -> String {
    let found = LOG.get().map(|log| ending(&log.file)).unwrap_or_default();
    format!(
        "MiniVidCut {} on {} ({})\n\n{}",
        app.package_info().version,
        std::env::consts::OS,
        std::env::consts::ARCH,
        if found.is_empty() { "No problems noted." } else { found.trim_end() }
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn log(folder: &Path) -> Log {
        Log { file: folder.join("logs").join(FILE), home: Some(r"C:\Users\Ada".into()), writing: Mutex::new(()) }
    }

    #[test]
    fn times_read_as_dates() {
        assert_eq!(utc(0), "1970-01-01 00:00:00Z");
        assert_eq!(utc(951_782_400), "2000-02-29 00:00:00Z");
        assert_eq!(utc(1_798_293_599), "2026-12-26 13:59:59Z");
    }

    #[test]
    fn an_entry_hides_the_home_folder_and_stays_one_entry() {
        let dir = tempfile::tempdir().unwrap();
        let log = log(dir.path());
        log.add(0, "Edits", "could not open C:\\Users\\Ada\\a.mp4\n1970 [app] \"C:\\\\Users\\\\Ada\\\\b.mp4\"").unwrap();
        let text = ending(&log.file);
        assert!(!text.contains("Ada"), "{text}");
        assert_eq!(text.lines().filter(|line| !line.starts_with(' ')).count(), 1, "{text}");
    }

    #[test]
    fn the_file_stays_small_and_a_report_starts_at_a_line() {
        let dir = tempfile::tempdir().unwrap();
        let log = log(dir.path());
        for at in 0..200 {
            log.add(at, "Edits", &"é".repeat(MAX_ENTRY * 2)).unwrap();
        }
        assert!(fs::metadata(&log.file).unwrap().len() < MAX_BYTES + 2 * MAX_ENTRY as u64 + 100);
        log.add(0, "Edits", "last").unwrap();
        let shown = ending(&log.file);
        assert!(shown.len() <= SHOWN && shown.starts_with("1970") && shown.ends_with("last\n"), "{}", &shown[..40]);
    }
}
