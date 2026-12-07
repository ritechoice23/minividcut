use std::io::{self, Read, Seek, SeekFrom};
use std::path::Path;
use std::process::Stdio;
use tokio::{
    io::AsyncWriteExt,
    process::{Child, ChildStdin, Command},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Mp4Layout {
    IndexFirst,
    IndexLast {
        header: usize,
        data_start: u64,
        data_end: u64,
    },
}

fn box_header(bytes: &[u8]) -> Option<(u64, [u8; 4], usize)> {
    let size = u32::from_be_bytes(bytes.get(..4)?.try_into().ok()?);
    let kind = bytes.get(4..8)?.try_into().ok()?;
    match size {
        0 => None,
        1 => Some((
            u64::from_be_bytes(bytes.get(8..16)?.try_into().ok()?),
            kind,
            16,
        )),
        size => Some((size.into(), kind, 8)),
    }
}

pub(crate) fn mp4_layout(prefix: &[u8]) -> Option<Mp4Layout> {
    let mut cursor = 0usize;
    while let Some((size, kind, header)) = box_header(prefix.get(cursor..)?) {
        if size < header as u64 {
            return None;
        }
        if &kind == b"moov" {
            return Some(Mp4Layout::IndexFirst);
        }
        let end = (cursor as u64).checked_add(size)?;
        if &kind == b"mdat" {
            return Some(Mp4Layout::IndexLast {
                header: cursor,
                data_start: cursor as u64 + header as u64,
                data_end: end,
            });
        }
        cursor = usize::try_from(end).ok()?;
    }
    None
}

/// Make a fast-start header from the original MP4's index. The saved original
/// is never modified. This only supports one bounded media box and chunk
/// offsets that all point inside it.
pub(crate) fn relocate_mp4_index(tail: &[u8], start: u64, end: u64) -> Option<Vec<u8>> {
    let mut bytes = tail;
    let mut index = None;
    while !bytes.is_empty() {
        let (size, kind, header) = box_header(bytes)?;
        let size = usize::try_from(size).ok()?;
        if size < header {
            return None;
        }
        let body = bytes.get(..size)?;
        if &kind == b"moov" {
            if index.is_some() {
                return None;
            }
            let mut moov = body.to_vec();
            let count = move_chunks(&mut moov[header..], start, end, size as u64, 0)?;
            if count == 0 {
                return None;
            }
            index = Some(moov);
        } else if !matches!(&kind, b"free" | b"skip" | b"wide") {
            return None;
        }
        bytes = &bytes[size..];
    }
    index
}

pub(crate) fn index_duration(index: &[u8]) -> Option<f64> {
    let (_, kind, header) = box_header(index)?;
    if &kind != b"moov" {
        return None;
    }
    let mut boxes = index.get(header..)?;
    while !boxes.is_empty() {
        let (size, kind, header) = box_header(boxes)?;
        let size = usize::try_from(size).ok()?;
        let data = boxes.get(header..size)?;
        if &kind == b"mvhd" {
            let (scale, ticks) = match data.first()? {
                0 => (
                    data.get(12..16)?,
                    u64::from(u32::from_be_bytes(data.get(16..20)?.try_into().ok()?)),
                ),
                1 => (
                    data.get(20..24)?,
                    u64::from_be_bytes(data.get(24..32)?.try_into().ok()?),
                ),
                _ => return None,
            };
            let scale = u32::from_be_bytes(scale.try_into().ok()?);
            return (scale > 0 && ticks > 0).then(|| ticks as f64 / f64::from(scale));
        }
        boxes = boxes.get(size..)?;
    }
    None
}

fn move_chunks(mut bytes: &mut [u8], start: u64, end: u64, shift: u64, depth: u8) -> Option<usize> {
    if depth > 8 {
        return None;
    }
    let mut count = 0usize;
    while !bytes.is_empty() {
        let (size, kind, header) = box_header(bytes)?;
        let size = usize::try_from(size).ok()?;
        let data = bytes.get_mut(header..size)?;
        match &kind {
            b"trak" | b"mdia" | b"minf" | b"stbl" => {
                count += move_chunks(data, start, end, shift, depth + 1)?
            }
            b"stco" | b"co64" => {
                let entries = u32::from_be_bytes(data.get(4..8)?.try_into().ok()?) as usize;
                let width = if &kind == b"co64" { 8 } else { 4 };
                let table = data.get_mut(8..)?;
                if table.len() != entries.checked_mul(width)? {
                    return None;
                }
                for entry in table.chunks_exact_mut(width) {
                    let offset = if width == 8 {
                        u64::from_be_bytes(entry.try_into().ok()?)
                    } else {
                        u64::from(u32::from_be_bytes(entry.try_into().ok()?))
                    };
                    if !(start..end).contains(&offset) {
                        return None;
                    }
                    let moved = offset.checked_add(shift)?;
                    if width == 8 {
                        entry.copy_from_slice(&moved.to_be_bytes());
                    } else {
                        entry.copy_from_slice(&u32::try_from(moved).ok()?.to_be_bytes());
                    }
                }
                count += entries;
            }
            _ => {}
        }
        bytes = bytes.get_mut(size..)?;
    }
    Some(count)
}

/// Append an ordinary fast-start MP4 to a fragmented, seekable preview as the
/// original bytes are saved separately. A tail-indexed file may yield nothing
/// from a pipe, in which case the editor opens the original after EOF.
pub(crate) struct FragmentWriter {
    child: Child,
    input: ChildStdin,
}

impl FragmentWriter {
    pub(crate) fn start(output: &Path) -> Option<Self> {
        let mut command = Command::from(crate::video::ffmpeg());
        command
            .args([
                "-protocol_whitelist",
                "pipe",
                "-format_whitelist",
                "mov",
                "-i",
                "pipe:0",
                "-map",
                "0:V:0",
                "-map",
                "0:a:0?",
                "-c",
                "copy",
                "-movflags",
                "+frag_keyframe+empty_moov+default_base_moof",
                "-frag_duration",
                "1000000",
                "-flush_packets",
                "1",
            ])
            .arg(output)
            .kill_on_drop(true)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        let mut child = command.spawn().ok()?;
        let input = child.stdin.take()?;
        Some(Self { child, input })
    }

    pub(crate) async fn write(&mut self, bytes: &[u8]) -> bool {
        // A failed decoder must not stop the independent original download.
        matches!(
            tokio::time::timeout(
                std::time::Duration::from_secs(3),
                self.input.write_all(bytes)
            )
            .await,
            Ok(Ok(()))
        )
    }

    pub(crate) async fn stop(mut self) {
        drop(self.input);
        if self.child.start_kill().is_ok() {
            let _ = self.child.wait().await;
        }
    }
}

/// Locate the last complete media fragment within the bytes already written.
/// This is a container boundary. The decoder must still verify track coverage
/// before this prefix is exposed for editing or export.
pub(crate) fn complete_fragment_prefix(
    input: &mut (impl Read + Seek),
    written: u64,
) -> io::Result<Option<u64>> {
    let mut cursor = 0;
    let mut initialized = false;
    let mut pending_fragment = false;
    let mut complete = None;
    while written - cursor >= 8 {
        input.seek(SeekFrom::Start(cursor))?;
        let mut header = [0; 8];
        input.read_exact(&mut header)?;
        let size = u32::from_be_bytes(header[..4].try_into().unwrap());
        let kind = &header[4..];
        let (size, header_size) = match size {
            // A box that extends to EOF cannot be considered complete while
            // the source is still being written.
            0 => break,
            1 if written - cursor >= 16 => {
                let mut extended = [0; 8];
                input.read_exact(&mut extended)?;
                (u64::from_be_bytes(extended), 16)
            }
            1 => break,
            size => (u64::from(size), 8),
        };
        if size < header_size || size > written - cursor {
            break;
        }
        cursor += size;

        match kind {
            b"moov" => initialized = true,
            b"moof" if initialized => pending_fragment = true,
            b"mdat" if pending_fragment => {
                complete = Some(cursor);
                pending_fragment = false;
            }
            _ => {}
        }
    }
    Ok(complete)
}

/// Copy a stable, complete prefix to an independent file. Readers of the
/// snapshot are unaffected by subsequent writes or failure of the transfer.
pub(crate) fn copy_fragment_prefix(
    mut input: impl Read + Seek,
    written: u64,
    output: &mut impl io::Write,
) -> io::Result<Option<u64>> {
    let Some(boundary) = complete_fragment_prefix(&mut input, written)? else {
        return Ok(None);
    };
    input.seek(SeekFrom::Start(0))?;
    if io::copy(&mut input.take(boundary), output)? != boundary {
        return Err(io::Error::new(
            io::ErrorKind::UnexpectedEof,
            "Video transfer ended while preparing a snapshot",
        ));
    }
    Ok(Some(boundary))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn atom(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
        [&(8 + data.len() as u32).to_be_bytes()[..], &kind[..], data].concat()
    }

    #[test]
    fn only_complete_media_fragments_advance_the_snapshot_boundary() {
        let mut bytes = atom(b"ftyp", b"isom");
        bytes.extend(atom(b"moov", b"init"));
        assert_eq!(
            complete_fragment_prefix(&mut Cursor::new(&bytes), bytes.len() as u64).unwrap(),
            None
        );
        bytes.extend(atom(b"moof", b"first"));
        bytes.extend(atom(b"mdat", b"frames"));
        let ready = bytes.len() as u64;
        bytes.extend(atom(b"moof", b"second"));
        bytes.extend(atom(b"mdat", b"more frames"));

        for length in ready..bytes.len() as u64 {
            assert_eq!(
                complete_fragment_prefix(&mut Cursor::new(&bytes), length).unwrap(),
                Some(ready)
            );
        }
        let mut snapshot = Vec::new();
        assert_eq!(
            copy_fragment_prefix(Cursor::new(&bytes), ready + 4, &mut snapshot).unwrap(),
            Some(ready)
        );
        assert_eq!(snapshot, bytes[..ready as usize]);
        assert_eq!(
            complete_fragment_prefix(&mut Cursor::new(&bytes), bytes.len() as u64).unwrap(),
            Some(bytes.len() as u64)
        );
    }

    #[test]
    fn a_regular_or_open_ended_mdat_is_not_a_complete_fragment() {
        let bytes = [
            atom(b"ftyp", b"isom"),
            atom(b"moov", b"init"),
            atom(b"mdat", b"data"),
        ]
        .concat();
        assert_eq!(
            complete_fragment_prefix(&mut Cursor::new(&bytes), bytes.len() as u64).unwrap(),
            None
        );
        let bytes = [
            bytes,
            atom(b"moof", b"next"),
            b"\0\0\0\0mdatpartial".to_vec(),
        ]
        .concat();
        assert_eq!(
            complete_fragment_prefix(&mut Cursor::new(&bytes), bytes.len() as u64).unwrap(),
            None
        );
    }
}
