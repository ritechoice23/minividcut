//! Comparing words with stills.
//!
//! How close words and a fitting picture come differs from one request to the next, so nothing here
//! goes by a fixed score. What is found is what stands out from the rest of the same footage.
use super::index::Index;
use serde::Serialize;

/// Of the way from a middling still up to the best one, how much a still must cover to count.
const STANDS_OUT: f32 = 0.6;
/// Stretches of one file, so that one long recording does not fill the whole list.
const PER_FILE: usize = 6;
/// Below this a line fits a file no better than any other line fits it.
const FITS: f32 = 0.02;

#[derive(Clone, Debug, PartialEq, Serialize)]
pub(crate) struct Shot {
    /// Which of the files that were searched.
    pub file: usize,
    /// Seconds into the file. Both are 0 for a photo.
    pub from: f32,
    pub to: f32,
    /// The still that fits best.
    pub at: f32,
    pub score: f32,
}

fn close(a: &[f32], b: &[f32]) -> f32 {
    a.iter().zip(b).map(|(a, b)| a * b).sum()
}

/// Where the part of a file ends that a still stands for.
fn until(index: &Index, row: usize) -> f32 {
    match index.rows.get(row + 1) {
        // A new shot began somewhere in the half second before it was seen.
        Some(next) if next.opens => (next.at - 0.5).max((index.rows[row].at + next.at) / 2.),
        Some(next) => next.at,
        None => index.duration.max(index.rows[row].at),
    }
}

/// The stretches that fit some words best, the best first.
pub(crate) fn shots(words: &[f32], files: &[(usize, Index)], most: usize) -> Vec<Shot> {
    let scores: Vec<Vec<f32>> = files.iter().map(|(_, index)| index.rows.iter().map(|row| close(words, &row.numbers)).collect()).collect();
    let mut all: Vec<f32> = scores.iter().flatten().copied().collect();
    if all.is_empty() {
        return Vec::new();
    }
    all.sort_by(f32::total_cmp);
    let (middle, best) = (all[(all.len() - 1) / 2], all[all.len() - 1]);
    let bar = middle + (best - middle) * STANDS_OUT;
    let mut found = Vec::new();
    for ((file, index), scores) in files.iter().zip(&scores) {
        let mut here: Vec<(Shot, usize)> = Vec::new();
        for (row, &score) in scores.iter().enumerate().filter(|(_, score)| **score >= bar) {
            let at = index.rows[row].at;
            match here.last_mut() {
                Some((shot, last)) if *last + 1 == row && !index.rows[row].opens => {
                    shot.to = until(index, row);
                    *last = row;
                    if score > shot.score {
                        (shot.score, shot.at) = (score, at);
                    }
                }
                _ => here.push((Shot { file: *file, from: at, to: until(index, row), at, score }, row)),
            }
        }
        let mut here: Vec<Shot> = here.into_iter().map(|one| one.0).collect();
        here.sort_by(|a, b| b.score.total_cmp(&a.score));
        here.truncate(PER_FILE);
        found.extend(here);
    }
    found.sort_by(|a, b| b.score.total_cmp(&a.score));
    found.truncate(most);
    found
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub(crate) struct Pair {
    pub line: usize,
    #[serde(flatten)]
    pub shot: Shot,
}

/// Gives each file at most one line, and each line at most one file: the pairs that fit clearly better
/// than the same line or file fits elsewhere, the clearest first.
pub(crate) fn pairs(lines: &[Vec<f32>], files: &[(usize, Index)]) -> Vec<Pair> {
    let best = |line: &[f32], index: &Index| {
        index.rows.iter().enumerate().map(|(row, still)| (close(line, &still.numbers), row)).max_by(|a, b| a.0.total_cmp(&b.0))
    };
    let files: Vec<&(usize, Index)> = files.iter().filter(|(_, index)| !index.rows.is_empty()).collect();
    let table: Vec<Vec<(f32, usize)>> = lines.iter().map(|line| files.iter().filter_map(|(_, index)| best(line, index)).collect()).collect();
    if files.is_empty() || lines.is_empty() {
        return Vec::new();
    }
    // Some pictures are close to any words, and some words to any picture.
    let mean = |values: &mut dyn Iterator<Item = f32>, count: usize| values.sum::<f32>() / count as f32;
    let by_line: Vec<f32> = table.iter().map(|row| mean(&mut row.iter().map(|one| one.0), files.len())).collect();
    let by_file: Vec<f32> = (0..files.len()).map(|file| mean(&mut table.iter().map(|row| row[file].0), lines.len())).collect();
    let mut all: Vec<(f32, usize, usize)> = Vec::new();
    for (line, row) in table.iter().enumerate() {
        for (file, one) in row.iter().enumerate() {
            // With one line or one file there is only the other to compare with.
            let usual = match (lines.len(), files.len()) {
                (1, _) => by_line[line],
                (_, 1) => by_file[file],
                _ => by_line[line].max(by_file[file]),
            };
            all.push((one.0 - usual, line, file));
        }
    }
    all.sort_by(|a, b| b.0.total_cmp(&a.0));
    let (mut lines_used, mut files_used) = (vec![false; lines.len()], vec![false; files.len()]);
    let mut found = Vec::new();
    for (score, line, file) in all {
        if score < FITS {
            break;
        }
        if lines_used[line] || files_used[file] {
            continue;
        }
        (lines_used[line], files_used[file]) = (true, true);
        let (number, index) = files[file];
        let row = table[line][file].1;
        // To the end of the shot, so a cutaway can be as long as it needs.
        let last = (row..index.rows.len()).take_while(|&at| at == row || !index.rows[at].opens).last().unwrap_or(row);
        let at = index.rows[row].at;
        found.push(Pair { line, shot: Shot { file: *number, from: at, to: until(index, last), at, score } });
    }
    found
}

#[cfg(test)]
mod tests {
    use super::{super::{index::Row, WIDTH}, *};

    fn toward(axis: usize, amount: f32) -> Vec<f32> {
        let mut numbers = vec![0.; WIDTH];
        numbers[axis] = amount;
        numbers[WIDTH - 1] = (1. - amount * amount).sqrt();
        numbers
    }
    fn words(axis: usize) -> Vec<f32> {
        let mut numbers = vec![0.; WIDTH];
        numbers[axis] = 1.;
        numbers
    }
    fn file(duration: f32, rows: &[(f32, bool, usize, f32)]) -> Index {
        Index { duration, rows: rows.iter().map(|&(at, opens, axis, amount)| Row { at, opens, numbers: toward(axis, amount) }).collect() }
    }

    #[test]
    fn neighbours_join_and_a_new_shot_starts_another() {
        let files = [
            (4, file(20., &[(0., true, 1, 0.1), (2., false, 0, 0.3), (4., false, 0, 0.32), (6., false, 1, 0.1), (8., true, 0, 0.29), (10., false, 0, 0.28), (12., true, 0, 0.27), (14., false, 1, 0.1), (16., false, 1, 0.1), (18., false, 1, 0.1)])),
            (7, file(0., &[(0., true, 1, 0.2)])),
        ];
        let found = shots(&words(0), &files, 10);
        let ends: Vec<_> = found.iter().map(|shot| (shot.file, shot.from, shot.to, shot.at)).collect();
        assert_eq!(ends, [(4, 2., 6., 4.), (4, 8., 11.5, 8.), (4, 12., 14., 12.)]);
        assert_eq!(shots(&words(0), &files, 1).len(), 1);
        assert!(shots(&words(0), &[], 5).is_empty());
    }

    #[test]
    fn the_last_still_reaches_the_end_and_a_photo_has_no_length() {
        let found = shots(&words(0), &[(0, file(9.5, &[(0., true, 0, 0.3)])), (1, file(0., &[(0., true, 0, 0.3)]))], 5);
        assert_eq!((found[0].to, found[1].to), (9.5, 0.));
    }

    #[test]
    fn each_file_goes_to_the_line_it_fits() {
        let files = [(0, file(30., &[(0., true, 5, 0.3), (2., false, 1, 0.3), (4., false, 5, 0.3), (6., true, 5, 0.3)])), (1, file(0., &[(0., true, 0, 0.3)])), (2, file(9., &[(0., true, 9, 0.3)]))];
        let found = pairs(&[words(0), words(1), words(2)], &files);
        let got: Vec<_> = found.iter().map(|pair| (pair.line, pair.shot.file, pair.shot.from, pair.shot.to)).collect();
        assert_eq!(got.len(), 2);
        assert!(got.contains(&(0, 1, 0., 0.)) && got.contains(&(1, 0, 2., 5.5)), "{got:?}");
    }

    #[test]
    fn one_line_or_one_file_still_finds_its_match() {
        let two = [(0, file(5., &[(0., true, 0, 0.3)])), (1, file(5., &[(0., true, 1, 0.3)]))];
        assert_eq!(pairs(&[words(1)], &two)[0].shot.file, 1);
        assert_eq!(pairs(&[words(3), words(0)], &two[..1])[0].line, 1);
        assert!(pairs(&[words(0)], &two[..1]).is_empty(), "nothing to compare with");
        assert!(pairs(&[], &two).is_empty() && pairs(&[words(0)], &[]).is_empty());
    }
}
