use std::{io, path::Path, time::Duration};
use tokio::{
    io::AsyncWriteExt,
    net::unix::pipe::{OpenOptions, Sender},
};
pub(in crate::recording) fn configure(_: &mut tokio::process::Command) {}
pub(in crate::recording) fn name(dir: Option<&Path>, _id: u64, kind: &str) -> String {
    dir.unwrap().join(kind).to_string_lossy().into_owned()
}
pub(in crate::recording) struct Channel {
    path: String,
    writer: Option<Sender>,
}
pub(in crate::recording) fn create(name: &str, _buffer: usize) -> io::Result<Channel> {
    let path = std::ffi::CString::new(name)?;
    // SAFETY: this path is inside the private directory owned by the writer.
    if unsafe { libc::mkfifo(path.as_ptr(), 0o600) } != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(Channel {
        path: name.into(),
        writer: None,
    })
}
impl Channel {
    pub async fn connect(&mut self) -> io::Result<()> {
        // FFmpeg opens inputs sequentially. A blocking open would prevent the first
        // video frame from being written and would survive cancellation.
        loop {
            match OpenOptions::new().open_sender(&self.path) {
                Ok(writer) => {
                    self.writer = Some(writer);
                    return Ok(());
                }
                Err(e) if e.raw_os_error() == Some(libc::ENXIO) => tokio::time::sleep(Duration::from_millis(5)).await,
                Err(e) => return Err(e),
            }
        }
    }
    pub async fn write_all(&mut self, bytes: &[u8]) -> io::Result<()> {
        self.writer
            .as_mut()
            .ok_or(io::ErrorKind::NotConnected)?
            .write_all(bytes)
            .await
    }
}
#[tokio::test]
async fn private_fifo_waits_for_reader_and_delivers_eof() {
    use std::os::unix::fs::PermissionsExt;
    let dir = super::disk::channel_dir(1).unwrap().unwrap();
    let path = name(Some(dir.path()), 1, "video");
    let mut channel = create(&path, 0).unwrap();
    for (p, mode) in [(dir.path(), 0o700), (Path::new(&path), 0o600)] {
        assert_eq!(p.metadata().unwrap().permissions().mode() & 0o777, mode);
    }
    assert!(tokio::time::timeout(Duration::from_millis(30), channel.connect())
        .await
        .is_err());
    let reader = tokio::task::spawn_blocking(move || std::fs::read(path).unwrap());
    channel.connect().await.unwrap();
    channel.write_all(&vec![42; 200000]).await.unwrap();
    drop(channel);
    assert_eq!(reader.await.unwrap(), vec![42; 200000]);
}

/// FFmpeg 9 (bundled on macOS) only accepts thread_queue_size on outputs.
pub(in crate::recording) fn input_queue(command: &mut tokio::process::Command, packets: &str) {
    if !cfg!(target_os = "macos") {
        command.args(["-thread_queue_size", packets]);
    }
}

#[tokio::test]
#[ignore = "measures one second of UHD frames without competing encoders"]
async fn measure_uhd_fifo() {
    let dir = super::disk::channel_dir(2).unwrap().unwrap();
    let path = name(Some(dir.path()), 2, "bench");
    let mut out = create(&path, 0).unwrap();
    let reader = tokio::task::spawn_blocking(move || {
        let mut file = std::fs::File::open(path).unwrap();
        io::copy(&mut file, &mut io::sink()).unwrap()
    });
    let frame = vec![128; 3840 * 2160 * 3 / 2];
    out.connect().await.unwrap();
    let start = std::time::Instant::now();
    for _ in 0..60 {
        out.write_all(&frame).await.unwrap();
    }
    drop(out);
    let bytes = reader.await.unwrap();
    let elapsed = start.elapsed().as_secs_f64();
    assert_eq!(bytes, frame.len() as u64 * 60);
    eprintln!(
        "UHD FIFO: {:.1} MiB/s, {:.1} fps",
        bytes as f64 / 1048576. / elapsed,
        60. / elapsed
    );
}
