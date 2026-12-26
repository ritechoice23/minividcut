//! The models that can be downloaded. Each file is pinned to one revision, size and checksum.
//! Both are under Apache-2.0. Models whose weights are for research only are left out.

pub(crate) struct Part {
    pub name: &'static str,
    /// Where it is in the model's repository.
    pub from: &'static str,
    pub bytes: u64,
    pub sha256: &'static str,
}

pub(crate) struct Model {
    pub id: &'static str,
    pub name: &'static str,
    pub detail: &'static str,
    pub licence: &'static str,
    url: &'static str,
    pub parts: [Part; 3],
    /// What fills the places after the last word.
    pub pad: i64,
    /// Was trained on words without punctuation.
    pub plain: bool,
}

pub(crate) const PICTURES: &str = "pictures.onnx";
pub(crate) const WORDS: &str = "words.onnx";
pub(crate) const TOKENS: &str = "tokenizer.json";

impl Model {
    pub fn bytes(&self) -> u64 {
        self.parts.iter().map(|part| part.bytes).sum()
    }
    pub fn url(&self, part: &Part) -> String {
        format!("{}/{}", self.url, part.from)
    }
}

/// The recommended one first.
pub(crate) const MODELS: [Model; 2] = [
    Model {
        id: "siglip2",
        name: "SigLIP 2",
        detail: "Search in many languages",
        licence: "Apache-2.0",
        url: "https://huggingface.co/onnx-community/siglip2-base-patch16-224-ONNX/resolve/dedd1e35000301332db9d8d769b3c0f9d5af72ad",
        parts: [
            Part { name: PICTURES, from: "onnx/vision_model_quantized.onnx", bytes: 94_553_333, sha256: "5f2b401c1a4fc095702a5d45348e17ad46c4f87064085365b43c6e8eaa5c0070" },
            Part { name: WORDS, from: "onnx/text_model_quantized.onnx", bytes: 283_438_275, sha256: "3a0603d3a00c05a80a6ded4743c16aaac7b1e62cdcc7e362e7ce418659b96400" },
            Part { name: TOKENS, from: "tokenizer.json", bytes: 34_363_039, sha256: "cb9140fae3ac5122c972d37adf83e1248471a38147ad76f8215c8872c6fd8322" },
        ],
        pad: 0,
        plain: false,
    },
    Model {
        id: "siglip",
        name: "SigLIP",
        detail: "Half the download, best in English",
        licence: "Apache-2.0",
        url: "https://huggingface.co/Xenova/siglip-base-patch16-224/resolve/4649052661e53c7000355844105f8a1792088239",
        parts: [
            Part { name: PICTURES, from: "onnx/vision_model_quantized.onnx", bytes: 99_499_129, sha256: "ef14a954f3d57e1806666432bd9785004c1dc27100aa260eee0cb0f10a5de058" },
            Part { name: WORDS, from: "onnx/text_model_quantized.onnx", bytes: 111_475_220, sha256: "ad0329b1f35acc66d8953ff2559ce358da8eb0a7011794cf951523d63a4dbce2" },
            Part { name: TOKENS, from: "tokenizer.json", bytes: 2_398_744, sha256: "4a17c975210be5ab4c36b47d8dae4eefb866dbfb1e676e394aad85dc30a3ae08" },
        ],
        pad: 1,
        plain: true,
    },
];

pub(crate) fn find(id: &str) -> Result<&'static Model, String> {
    MODELS.iter().find(|model| model.id == id).ok_or_else(|| "That model is not offered.".to_string())
}
