//! What one camera is asked to do with its background.
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Mode {
    #[default]
    Off,
    /// A model finds the person.
    Ai,
    /// Everything close to one colour goes. Needs no download.
    Key,
}

/// How hard the computer is asked to work. Auto lets the governor decide.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Effort {
    #[default]
    Auto,
    Quality,
    Fast,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub(crate) enum Backdrop {
    Colour { colour: [u8; 3] },
    Blur { amount: f64 },
    Image { id: String },
    Video { id: String },
}

impl Default for Backdrop {
    fn default() -> Self {
        Self::Blur { amount: 0.6 }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct Cutout {
    pub mode: Mode,
    pub backdrop: Backdrop,
    /// A model's id from the catalogue. Empty means the one recommended for this computer.
    pub model: String,
    /// Shrinks (negative) or grows (positive) the person's outline, -1 to 1.
    pub edge: f64,
    /// How gradual the outline is, 0 hard to 1 soft.
    pub softness: f64,
    /// The colour to remove in key mode.
    pub key: [u8; 3],
    /// How far from the key colour still counts as background, 0 to 1.
    pub tolerance: f64,
    pub effort: Effort,
    /// Shows the cut-out as black and white, for tuning.
    pub show_mask: bool,
}

impl Default for Cutout {
    fn default() -> Self {
        Self {
            mode: Mode::Off,
            backdrop: Backdrop::default(),
            model: String::new(),
            edge: 0.0,
            softness: 0.4,
            key: [0, 177, 64],
            tolerance: 0.35,
            effort: Effort::Auto,
            show_mask: false,
        }
    }
}

impl Cutout {
    pub fn on(&self) -> bool {
        self.mode != Mode::Off
    }

    pub fn validate(&self) -> Result<(), String> {
        let unit = |value: f64| (0.0..=1.0).contains(&value);
        let valid = (-1.0..=1.0).contains(&self.edge)
            && unit(self.softness)
            && unit(self.tolerance)
            && match &self.backdrop {
                Backdrop::Blur { amount } => unit(*amount),
                Backdrop::Image { id } | Backdrop::Video { id } => id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'),
                Backdrop::Colour { .. } => true,
            }
            && self.model.len() <= 32;
        valid.then_some(()).ok_or_else(|| "That background setting is out of range.".into())
    }

    /// True when a change leaves the running work as it was: only how the result looks moved.
    pub fn same_engine(&self, other: &Self) -> bool {
        self.mode == other.mode && self.model == other.model && self.effort == other.effort
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_reject_what_cannot_be_drawn() {
        assert!(Cutout::default().validate().is_ok());
        assert!(Cutout { edge: 2.0, ..Cutout::default() }.validate().is_err());
        assert!(Cutout { softness: f64::NAN, ..Cutout::default() }.validate().is_err());
        assert!(Cutout { tolerance: -0.1, ..Cutout::default() }.validate().is_err());
        assert!(Cutout { backdrop: Backdrop::Blur { amount: 3.0 }, ..Cutout::default() }.validate().is_err());
        assert!(Cutout { backdrop: Backdrop::Image { id: "../secret".into() }, ..Cutout::default() }.validate().is_err());
        assert!(Cutout { backdrop: Backdrop::Image { id: "a1-b2".into() }, ..Cutout::default() }.validate().is_ok());
    }

    #[test]
    fn the_window_can_send_and_receive_the_same_shape() {
        let text = r#"{"mode":"ai","backdrop":{"kind":"colour","colour":[1,2,3]},"edge":0.2}"#;
        let parsed: Cutout = serde_json::from_str(text).unwrap();
        assert_eq!(parsed.mode, Mode::Ai);
        assert_eq!(parsed.backdrop, Backdrop::Colour { colour: [1, 2, 3] });
        assert_eq!(parsed.softness, 0.4);
        let back: Cutout = serde_json::from_str(&serde_json::to_string(&parsed).unwrap()).unwrap();
        assert_eq!(back, parsed);
    }

    #[test]
    fn only_look_changes_leave_the_engine_alone() {
        let base = Cutout { mode: Mode::Ai, ..Cutout::default() };
        assert!(base.same_engine(&Cutout { edge: 0.5, ..base.clone() }));
        assert!(!base.same_engine(&Cutout { model: "fast".into(), ..base.clone() }));
        assert!(!base.same_engine(&Cutout { mode: Mode::Key, ..base.clone() }));
    }
}
