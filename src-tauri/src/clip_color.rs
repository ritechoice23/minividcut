//! A clip's colour on export. The app sends the arithmetic behind the CSS filter its preview uses,
//! and it is done here in RGB, so the file looks like the preview.

use crate::video::Result;
use serde::Deserialize;

/// Looks and adjustments together need fewer than this.
const MAX_STEPS: usize = 16;

/// One step. Each result is clamped to the picture's range, as a browser does between functions.
#[derive(Clone, Copy, Deserialize)]
#[serde(untagged)]
pub enum ColorStep {
    /// Rows for red, green and blue: how much of each input channel goes into them.
    Mix { matrix: [f64; 9] },
    /// Every channel, 0 to 1, times `gain` plus `offset`.
    Level { gain: f64, offset: f64 },
}

pub struct Grade {
    /// Added to the scale filter that already sizes the picture, so it is only converted once.
    pub decode: String,
    /// The steps, on RGB frames.
    pub steps: String,
    /// Back to what the encoders and the rest of the export take.
    pub encode: String,
}

/// The filters for a clip's colour, or none when it is as filmed. `matrix` is how the source stores colour.
pub fn grade(steps: &[ColorStep], matrix: &str) -> Result<Option<Grade>> {
    if steps.is_empty() {
        return Ok(None);
    }
    let usable = |step: &ColorStep| match step {
        ColorStep::Mix { matrix } => matrix.iter().all(|value| value.is_finite() && value.abs() <= 2.0),
        ColorStep::Level { gain, offset } => {
            gain.is_finite() && (0.0..=4.0).contains(gain) && offset.is_finite() && offset.abs() <= 2.0
        }
    };
    if steps.len() > MAX_STEPS || !steps.iter().all(usable) {
        return Err("This clip's color settings are not valid. Reset its color and export again.".into());
    }
    let filters: Vec<String> = steps
        .iter()
        .map(|step| match step {
            ColorStep::Mix { matrix: m } => format!(
                "colorchannelmixer=rr={:.6}:rg={:.6}:rb={:.6}:gr={:.6}:gg={:.6}:gb={:.6}:br={:.6}:bg={:.6}:bb={:.6}",
                m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8]
            ),
            ColorStep::Level { gain, offset } => {
                let level = format!("clip(val*{gain:.6}+maxval*({offset:.6})\\,0\\,maxval)");
                format!("lutrgb=r={level}:g={level}:b={level}")
            }
        })
        .collect();
    Ok(Some(Grade {
        // Ten bits, so several steps in a row do not band.
        decode: format!(":in_color_matrix={matrix},format=gbrp10le"),
        steps: filters.join(","),
        encode: format!("scale=out_color_matrix={matrix}:out_range=tv,format=yuv420p"),
    }))
}

/// How a source stores colour, in the names the scale filter takes. A file that does not say is read
/// the way players read it: high definition as BT.709 and anything smaller as BT.601.
pub fn source_matrix(color_space: &str, height: u64) -> &'static str {
    match color_space.trim() {
        "bt709" => "bt709",
        "smpte170m" | "bt470bg" => "bt601",
        "bt2020nc" | "bt2020c" => "bt2020",
        _ if height >= 720 => "bt709",
        _ => "bt601",
    }
}
