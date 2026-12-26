//! The numbers of each file, kept on disk. They belong to one file as it is now and to one model, so a
//! changed file is looked through again. The folder is a cache: anything in it can be made again.
use super::{catalog::Model, WIDTH};
use sha2::{Digest, Sha256};
use std::{fs, io::Write, path::{Path, PathBuf}, time::{SystemTime, UNIX_EPOCH}};

const MAGIC: &[u8; 8] = b"MVCPIC01";
/// What all files together may take up. The ones used longest ago go first.
const MOST: u64 = 1 << 30;
const ROW: usize = 5 + WIDTH * 2;

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Row {
    /// Seconds into the file.
    pub at: f32,
    pub opens: bool,
    /// A direction, so of length one.
    pub numbers: Vec<f32>,
}

/// Everything known of one file.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Index {
    pub duration: f32,
    pub rows: Vec<Row>,
}

pub(crate) fn file(folder: &Path, path: &Path, model: &Model) -> Result<PathBuf, String> {
    let about = fs::metadata(path).map_err(|_| "This file can’t be found.".to_string())?;
    let changed = about.modified().ok().and_then(|at| at.duration_since(UNIX_EPOCH).ok()).map_or(0, |at| at.as_millis());
    let name = Sha256::digest(format!("{}|{}|{changed}|{}|{}", path.to_string_lossy(), about.len(), model.id, model.parts[0].sha256));
    Ok(folder.join(format!("{}.pic", name[..16].iter().map(|byte| format!("{byte:02x}")).collect::<String>())))
}

impl Index {
    fn write(&self) -> Vec<u8> {
        let mut bytes = Vec::with_capacity(16 + self.rows.len() * ROW);
        bytes.extend_from_slice(MAGIC);
        bytes.extend_from_slice(&self.duration.to_le_bytes());
        bytes.extend_from_slice(&(self.rows.len() as u32).to_le_bytes());
        for row in &self.rows {
            bytes.extend_from_slice(&row.at.to_le_bytes());
            bytes.push(u8::from(row.opens));
            for number in &row.numbers {
                bytes.extend_from_slice(&((number * 32767.) as i16).to_le_bytes());
            }
        }
        bytes
    }

    fn read(bytes: &[u8]) -> Option<Self> {
        let four = |at: usize| bytes.get(at..at + 4).and_then(|part| part.try_into().ok());
        let rows = bytes.get(16..)?;
        if !bytes.starts_with(MAGIC) || rows.len() != u32::from_le_bytes(four(12)?) as usize * ROW {
            return None;
        }
        Some(Self {
            duration: f32::from_le_bytes(four(8)?),
            rows: rows.chunks_exact(ROW).map(|row| Row {
                at: f32::from_le_bytes([row[0], row[1], row[2], row[3]]),
                opens: row[4] == 1,
                numbers: row[5..].chunks_exact(2).map(|two| f32::from(i16::from_le_bytes([two[0], two[1]])) / 32767.).collect(),
            }).collect(),
        })
    }

    /// A missing or damaged file is the same as one that was never looked through.
    pub fn load(file: &Path) -> Option<Self> {
        let index = Self::read(&fs::read(file).ok()?)?;
        // Marks it as used, so it is among the last to go.
        if let Ok(file) = fs::File::options().append(true).open(file) {
            let _ = file.set_modified(SystemTime::now());
        }
        Some(index)
    }

    pub fn save(&self, file: &Path) -> Result<(), String> {
        let failed = |_| "The search data could not be saved. Check that there is free disk space.".to_string();
        let folder = file.parent().ok_or("Missing folder.")?;
        fs::create_dir_all(folder).map_err(failed)?;
        let mut fresh = tempfile::NamedTempFile::new_in(folder).map_err(failed)?;
        fresh.write_all(&self.write()).map_err(failed)?;
        fresh.persist(file).map_err(|error| failed(error.error))?;
        tidy(folder, MOST);
        Ok(())
    }
}

/// Every saved file with its size, the one used longest ago first.
fn saved(folder: &Path) -> Vec<(SystemTime, u64, PathBuf)> {
    let mut all: Vec<_> = fs::read_dir(folder).into_iter().flatten().flatten().filter(|entry| entry.path().extension().is_some_and(|end| end == "pic"))
        .filter_map(|entry| entry.metadata().ok().map(|about| (about.modified().unwrap_or(UNIX_EPOCH), about.len(), entry.path()))).collect();
    all.sort();
    all
}

fn tidy(folder: &Path, most: u64) {
    let all = saved(folder);
    let mut total: u64 = all.iter().map(|one| one.1).sum();
    for (_, size, path) in all {
        if total > most && fs::remove_file(path).is_ok() {
            total -= size;
        }
    }
}

pub(crate) fn bytes(folder: &Path) -> u64 {
    saved(folder).iter().map(|one| one.1).sum()
}

pub(crate) fn clear(folder: &Path) -> Result<(), String> {
    saved(folder).iter().try_for_each(|one| fs::remove_file(&one.2)).map_err(|_| "Couldn’t clear the search data.".to_string())
}

#[cfg(test)]
mod tests {
    use super::{super::catalog::MODELS, *};

    fn index() -> Index {
        let numbers: Vec<f32> = (0..WIDTH).map(|at| if at == 3 { 0.6 } else if at == 9 { -0.8 } else { 0. }).collect();
        Index { duration: 12.5, rows: vec![Row { at: 0., opens: true, numbers: numbers.clone() }, Row { at: 2., opens: false, numbers }] }
    }

    #[test]
    fn what_was_saved_is_read_back() {
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("deep").join("a.pic");
        index().save(&file).unwrap();
        let back = Index::load(&file).unwrap();
        assert_eq!((back.duration, back.rows.len(), back.rows[1].at, back.rows[0].opens, back.rows[1].opens), (12.5, 2, 2., true, false));
        assert!((back.rows[0].numbers[3] - 0.6).abs() < 1e-4 && (back.rows[0].numbers[9] + 0.8).abs() < 1e-4);
        assert!(bytes(file.parent().unwrap()) > 3000);
        clear(file.parent().unwrap()).unwrap();
        assert!(Index::load(&file).is_none());
    }

    #[test]
    fn a_damaged_file_counts_as_nothing() {
        let whole = index().write();
        assert!(Index::read(&whole).is_some());
        assert!(Index::read(&whole[..whole.len() - 1]).is_none());
        assert!(Index::read(b"MVCPIC01").is_none());
        assert!(Index::read(&[]).is_none());
    }

    #[test]
    fn a_changed_file_or_another_model_starts_afresh() {
        let folder = tempfile::tempdir().unwrap();
        let video = folder.path().join("a.mp4");
        fs::write(&video, "one").unwrap();
        let before = file(folder.path(), &video, &MODELS[0]).unwrap();
        assert_ne!(before, file(folder.path(), &video, &MODELS[1]).unwrap());
        fs::write(&video, "longer").unwrap();
        assert_ne!(before, file(folder.path(), &video, &MODELS[0]).unwrap());
        assert!(file(folder.path(), &folder.path().join("gone.mp4"), &MODELS[0]).is_err());
    }

    #[test]
    fn the_ones_used_longest_ago_go_first() {
        let folder = tempfile::tempdir().unwrap();
        for (at, name) in ["a", "b", "c"].iter().enumerate() {
            let path = folder.path().join(format!("{name}.pic"));
            fs::write(&path, [0; 100]).unwrap();
            fs::File::options().append(true).open(path).unwrap().set_modified(UNIX_EPOCH + std::time::Duration::from_secs(10 - at as u64)).unwrap();
        }
        tidy(folder.path(), 150);
        assert_eq!(saved(folder.path()).iter().map(|one| one.2.file_name().unwrap().to_owned()).collect::<Vec<_>>(), ["a.pic"]);
    }
}
