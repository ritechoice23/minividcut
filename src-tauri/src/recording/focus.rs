//! Which window the picture follows in Windows mode.
//!
//! The system reports every window that takes the keyboard. This waits until one has kept it
//! for a moment before saying so, so an Alt+Tab through three windows moves the picture once,
//! to where it lands, and the studio itself never counts: clicking Stop is not a change of
//! focus.
use super::clock::SECOND;
use serde::Serialize;
use std::time::Duration;

/// How long a window must keep the keyboard before the picture moves to it.
pub(super) const SETTLE: i64 = SECOND * 15 / 100;

/// What the window is told once focus has settled.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Focused {
    /// The ticked window now in front, or `None` when it is one that was not ticked. Its
    /// name is never sent: what is not shared stays private.
    pub source: Option<String>,
}

#[derive(Default)]
pub(super) struct Settle {
    pending: Option<(String, i64)>,
    sent: Option<String>,
}

impl Settle {
    /// Notes a window taking the keyboard at `at`. `ours` is the studio, and is ignored.
    pub fn push(&mut self, key: String, ours: bool, at: i64) {
        if !ours {
            self.pending = Some((key, at));
        }
    }

    /// The window that has kept the keyboard long enough, once, or nothing.
    pub fn due(&mut self, at: i64) -> Option<String> {
        let (_, since) = self.pending.as_ref()?;
        if at - since < SETTLE {
            return None;
        }
        let (key, _) = self.pending.take()?;
        if self.sent.as_ref() == Some(&key) {
            return None;
        }
        self.sent = Some(key.clone());
        Some(key)
    }

    /// How long to wait before `due` could answer, or `None` when nothing is waiting.
    pub fn wait(&self, at: i64) -> Option<Duration> {
        let (_, since) = self.pending.as_ref()?;
        Some(Duration::from_nanos((since + SETTLE - at).max(0) as u64 * 100))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const MS: i64 = SECOND / 1000;

    #[test]
    fn a_quick_alt_tab_moves_the_picture_once_to_where_it_lands() {
        let mut settle = Settle::default();
        settle.push("editor".into(), false, 0);
        settle.push("notes".into(), false, 40 * MS);
        settle.push("browser".into(), false, 90 * MS);
        assert_eq!(settle.due(200 * MS), None, "still settling");
        assert_eq!(settle.wait(200 * MS), Some(Duration::from_millis(40)));
        assert_eq!(settle.due(240 * MS).as_deref(), Some("browser"));
        assert_eq!(settle.due(900 * MS), None, "said once");
        assert_eq!(settle.wait(900 * MS), None);
    }

    #[test]
    fn the_studio_never_counts_as_a_change_of_focus() {
        let mut settle = Settle::default();
        settle.push("editor".into(), false, 0);
        assert_eq!(settle.due(SETTLE).as_deref(), Some("editor"));
        // Clicking Stop, a control or the studio itself changes nothing.
        settle.push("studio".into(), true, SETTLE * 2);
        assert_eq!(settle.due(SETTLE * 10), None);
        // Going into the studio and straight back to the same window says nothing again.
        settle.push("editor".into(), false, SETTLE * 11);
        assert_eq!(settle.due(SETTLE * 13), None);
        // A window clicked just before the studio still lands.
        settle.push("browser".into(), false, SETTLE * 20);
        settle.push("studio".into(), true, SETTLE * 20 + 20 * MS);
        assert_eq!(settle.due(SETTLE * 21).as_deref(), Some("browser"));
    }
}
