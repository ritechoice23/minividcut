use std::io::{self, Read, Seek, SeekFrom};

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
