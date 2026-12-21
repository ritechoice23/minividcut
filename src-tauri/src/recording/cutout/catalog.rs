//! The background-removal models people can choose from, and the runtime that runs them.
//!
//! Every file is pinned to one size and checksum. Nothing here is bundled in the installer:
//! a model is downloaded when someone asks for it, so people who never use the feature never
//! pay for it. The scores come from running each model on the same talking-head footage
//! (a plain wall, a microphone arm, moving hands); they are ratings from 1 to 5.
//!
//! Licences: models under MIT, BSD or Apache terms are offered normally and may be the
//! default. A model under a copyleft licence is offered as a separate, optional download,
//! marked with its licence, never bundled and never the default. It is read as data by this
//! program and no code from it is linked in. Anything non-commercial or unclear is left out.
use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Kind {
    /// MediaPipe selfie segmentation: tiny and fast, with a rougher edge.
    Selfie,
    /// MODNet: per-frame portrait matting with fine edges and hair.
    Modnet,
    /// Robust Video Matting: remembers the last frame, so it is the steadiest.
    Rvm,
}

/// One input size a model can be run at: width, height, and the share of that the model
/// itself works on (Robust Video Matting only), as a percentage.
pub(crate) type Size = (usize, usize, u32);

pub(crate) struct Model {
    pub id: &'static str,
    pub name: &'static str,
    pub tagline: &'static str,
    pub kind: Kind,
    pub file: &'static str,
    pub url: &'static str,
    pub bytes: u64,
    pub sha256: &'static str,
    pub licence: &'static str,
    /// Under a copyleft licence. Offered as an optional download, never the default.
    pub copyleft: bool,
    /// Best quality first. The governor steps down this list on a slow computer.
    pub sizes: [Size; 3],
    /// Whether a graphics card can run it. Recurrent models cannot be given fixed shapes.
    pub gpu: bool,
    pub steadiness: u8,
    pub edges: u8,
    pub hair: u8,
    pub busy: u8,
    /// Milliseconds for one picture at the best size, on one core of an ordinary laptop
    /// processor. Used to rank models for a computer before it has been timed.
    pub cost_ms: f32,
}

pub(crate) const MODELS: [Model; 3] = [
    Model {
        id: "fast",
        name: "MediaPipe Selfie",
        tagline: "Tiny and quick, for slower computers",
        kind: Kind::Selfie,
        file: "selfie-landscape.onnx",
        url: "https://huggingface.co/onnx-community/mediapipe_selfie_segmentation_landscape/resolve/2497d5bec26c626c7b3c4edc6e1fefc21b64f6c3/onnx/model.onnx",
        bytes: 462_338,
        sha256: "7a0adcfdb1715d3b0ff0f61486d8a181c33f4a208343a5abfccbc6540e872d24",
        licence: "Apache-2.0",
        copyleft: false,
        sizes: [(256, 144, 100), (256, 144, 100), (256, 144, 100)],
        gpu: true,
        steadiness: 3,
        edges: 2,
        hair: 1,
        busy: 2,
        cost_ms: 4.0,
    },
    Model {
        id: "balanced",
        name: "MODNet",
        tagline: "Clean edges and hair on any background",
        kind: Kind::Modnet,
        file: "modnet.onnx",
        url: "https://huggingface.co/Xenova/modnet/resolve/fa2fa546052fba4c08921230a26cc69a333fca12/onnx/model.onnx",
        bytes: 25_888_640,
        sha256: "07c308cf0fc7e6e8b2065a12ed7fc07e1de8febb7dc7839d7b7f15dd66584df9",
        licence: "Apache-2.0",
        copyleft: false,
        sizes: [(320, 192, 100), (256, 160, 100), (192, 128, 100)],
        gpu: true,
        steadiness: 3,
        edges: 4,
        hair: 4,
        busy: 4,
        cost_ms: 70.0,
    },
    Model {
        id: "steady",
        name: "Robust Video Matting",
        tagline: "The steadiest picture, with the least flicker",
        kind: Kind::Rvm,
        file: "rvm-mobilenetv3.onnx",
        url: "https://github.com/PeterL1n/RobustVideoMatting/releases/download/v1.0.0/rvm_mobilenetv3_fp32.onnx",
        bytes: 14_975_696,
        sha256: "88d4531297118f595bf2fd60f6f566aec2e559393802d1f436c380f0cbbd2828",
        licence: "GPL-3.0",
        copyleft: true,
        sizes: [(384, 224, 50), (320, 192, 50), (256, 160, 100)],
        gpu: false,
        steadiness: 5,
        edges: 5,
        hair: 4,
        busy: 5,
        cost_ms: 40.0,
    },
];

pub(crate) fn find(id: &str) -> Option<&'static Model> {
    MODELS.iter().find(|model| model.id == id)
}

/// The model to put first for a computer: the best permissively licensed one it can run
/// smoothly. A graphics card or six cores can run MODNet at a steady pace; otherwise the
/// small one is kept in charge so the recording is never held back.
pub(crate) fn recommended(cores: usize, accelerated: bool) -> &'static str {
    if accelerated || cores >= 6 { "balanced" } else { "fast" }
}

pub(crate) use crate::recording::platform::cutout::runtime;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_model_is_pinned_and_the_default_is_never_copyleft() {
        for model in &MODELS {
            assert_eq!(model.sha256.len(), 64, "{}", model.id);
            assert!(model.url.starts_with("https://"), "{}", model.id);
            assert!(model.bytes > 0);
            assert_eq!(model.copyleft, model.licence.starts_with("GPL"), "{}", model.id);
        }
        for (cores, accelerated) in [(2, false), (4, false), (8, false), (2, true), (16, true)] {
            assert!(!find(recommended(cores, accelerated)).unwrap().copyleft);
        }
    }

    #[test]
    fn ids_are_unique_and_found() {
        for model in &MODELS {
            assert_eq!(find(model.id).unwrap().file, model.file);
        }
        assert!(find("nope").is_none());
        let mut ids: Vec<_> = MODELS.iter().map(|model| model.id).collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), MODELS.len());
    }

    #[test]
    fn sizes_fit_what_each_model_can_take() {
        for model in &MODELS {
            for (width, height, share) in model.sizes {
                assert!((1..=100).contains(&share));
                match model.kind {
                    Kind::Selfie => assert_eq!((width, height), (256, 144)),
                    // Both take any size that divides by 32.
                    Kind::Modnet => assert!(width % 32 == 0 && height % 32 == 0),
                    Kind::Rvm => assert!(width % 32 == 0 && height % 32 == 0 || share == 100 && width % 16 == 0 && height % 16 == 0),
                }
            }
            assert!(model.sizes.windows(2).all(|pair| pair[0].0 >= pair[1].0));
        }
    }
}
