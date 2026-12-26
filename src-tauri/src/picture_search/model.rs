//! Runs a model: a still or a line of words in, numbers out. On the processor on every system, because
//! these compressed models gain little from a graphics card and then find the same everywhere.
use super::{catalog::{self, Model}, install, stills::SIDE, WIDTH};
use crate::recording::cutout::{install as shared, runtime};
use ort::{session::{builder::GraphOptimizationLevel, Session, SessionInputValue}, value::Tensor};
use std::{path::Path, sync::Mutex, time::{Duration, Instant}};
use tokenizers::Tokenizer;

/// Words the models read of one request. Every request is filled up to this.
const LENGTH: usize = 64;
const END: i64 = 1;
/// How long the word half stays in memory after a search.
const IDLE: Duration = Duration::from_secs(180);

fn failed(error: impl std::fmt::Display) -> String {
    format!("Search by picture failed: {error}")
}

fn open(root: &Path, model: &Model, part: &str) -> Result<Session, String> {
    let cores = std::thread::available_parallelism().map_or(2, |count| count.get());
    let environment = runtime::environment(&shared::library(root))?;
    Session::builder(environment).map_err(failed)?
        .with_optimization_level(GraphOptimizationLevel::Level3).map_err(failed)?
        .with_intra_threads((cores / 2).clamp(1, 4)).map_err(failed)?
        .with_inter_threads(1).map_err(failed)?
        // Waiting threads would use a core for nothing between pictures.
        .with_intra_op_spinning(false).map_err(failed)?
        .commit_from_file(install::folder(root, model).join(part)).map_err(failed)
}

/// The one list of numbers a model gives for its input, as a direction.
fn run(session: &mut Session, input: SessionInputValue<'_>) -> Result<Vec<f32>, String> {
    let name = session.inputs().first().ok_or_else(|| failed("no input"))?.name().to_string();
    let outputs = session.run(vec![(name, input)]).map_err(failed)?;
    // The models also give numbers for every patch or word. Only the summary has two dimensions.
    let found = outputs.values().find_map(|value| {
        let (shape, numbers) = value.try_extract_tensor::<f32>().ok()?;
        (shape.len() == 2 && numbers.len() == WIDTH).then(|| numbers.to_vec())
    });
    let mut numbers = found.ok_or_else(|| failed("an answer of the wrong size"))?;
    let length = numbers.iter().map(|number| number * number).sum::<f32>().sqrt();
    if !length.is_finite() || length < 1e-6 {
        return Err(failed("an empty answer"));
    }
    numbers.iter_mut().for_each(|number| *number /= length);
    Ok(numbers)
}

/// The half of a model that looks at pictures.
pub(crate) struct Eye(Session);

impl Eye {
    pub fn open(root: &Path, model: &Model) -> Result<Self, String> {
        open(root, model, catalog::PICTURES).map(Self)
    }

    pub fn see(&mut self, rgb: &[u8]) -> Result<Vec<f32>, String> {
        let input = Tensor::from_array(([1usize, 3, SIDE, SIDE], planes(rgb))).map_err(failed)?;
        run(&mut self.0, input.into())
    }
}

/// All of the red, then the green, then the blue, from -1 to 1.
fn planes(rgb: &[u8]) -> Vec<f32> {
    (0..3).flat_map(|colour| rgb.iter().skip(colour).step_by(3).map(|value| f32::from(*value) / 127.5 - 1.)).collect()
}

/// The numbers a model knows words by, always `LENGTH` of them.
fn tokens(tokenizer: &Tokenizer, model: &Model, text: &str) -> Result<Vec<i64>, String> {
    let mut text = text.to_lowercase();
    if model.plain {
        text.retain(|letter| !letter.is_ascii_punctuation());
    }
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let read = tokenizer.encode(text, false).map_err(failed)?;
    let filled = read.get_attention_mask().iter().zip(read.get_ids());
    let mut ids: Vec<i64> = filled.filter(|(real, _)| **real == 1).map(|(_, id)| i64::from(*id)).take(LENGTH - 1).collect();
    ids.push(END);
    ids.resize(LENGTH, model.pad);
    Ok(ids)
}

struct Reader {
    model: &'static str,
    session: Session,
    tokenizer: Tokenizer,
    used: Instant,
}

static READER: Mutex<Option<Reader>> = Mutex::new(None);

fn reader() -> std::sync::MutexGuard<'static, Option<Reader>> {
    READER.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Lets go of the word half, which is the larger one.
pub(crate) fn forget_words() {
    *reader() = None;
}

/// The numbers for each line of words.
pub(crate) fn words(root: &Path, model: &'static Model, lines: &[String]) -> Result<Vec<Vec<f32>>, String> {
    let mut open_one = reader();
    if open_one.as_ref().is_none_or(|reader| reader.model != model.id) {
        *open_one = None;
        let tokenizer = Tokenizer::from_file(install::folder(root, model).join(catalog::TOKENS)).map_err(failed)?;
        *open_one = Some(Reader { model: model.id, session: open(root, model, catalog::WORDS)?, tokenizer, used: Instant::now() });
        std::thread::spawn(|| loop {
            std::thread::sleep(IDLE);
            let mut reader = reader();
            if reader.as_ref().is_none_or(|reader| reader.used.elapsed() >= IDLE) {
                *reader = None;
                break;
            }
        });
    }
    let reader = open_one.as_mut().ok_or_else(|| failed("no model"))?;
    let read = lines.iter().map(|line| {
        let input = Tensor::from_array(([1usize, LENGTH], tokens(&reader.tokenizer, model, line)?)).map_err(failed)?;
        run(&mut reader.session, input.into())
    }).collect();
    reader.used = Instant::now();
    read
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn colours_are_split_and_scaled() {
        assert_eq!(planes(&[0, 255, 0, 255, 255, 0]), [-1., 1., 1., 1., -1., -1.]);
    }

    #[test]
    fn words_are_lowered_ended_and_filled_up() {
        let tokenizer: Tokenizer = include_str!("../../tests/fixtures/picture-search/tokenizer.json").parse().unwrap();
        let [many, plain] = &catalog::MODELS;
        let read = tokens(&tokenizer, many, " Red  BLUE! ").unwrap();
        assert_eq!((read.len(), &read[..6]), (LENGTH, &[5, 6, 7, 1, 0, 0][..]));
        let read = tokens(&tokenizer, plain, "Red blue!").unwrap();
        assert_eq!(&read[..5], [5, 6, 1, 1, 1]);
        let read = tokens(&tokenizer, many, &"red ".repeat(200)).unwrap();
        assert_eq!((read.len(), read[62], read[63]), (LENGTH, 5, 1));
    }
}
