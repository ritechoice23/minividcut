//! Windows-only encoder experiment. Synthetic inputs only, never opens user devices.
use crate::recording::fixtures::{render, tone};
use crate::video::command;
use std::{io, path::Path, process::Stdio, time::Duration};
use tokio::{
    io::AsyncWriteExt,
    net::windows::named_pipe::ServerOptions,
    time::{sleep_until, timeout, Instant},
};

async fn send(
    name: String,
    count: u32,
    video: bool,
    width: usize,
    height: usize,
    start: Instant,
    write_budget: Duration,
) -> io::Result<()> {
    let mut pipe = ServerOptions::new()
        .first_pipe_instance(true)
        .reject_remote_clients(true)
        .create(name)?;
    pipe.connect().await?;
    let mut frame = vec![0; if video { width * height * 3 / 2 } else { 0 }];
    for tick in 0..count {
        sleep_until(start + Duration::from_nanos(u64::from(tick) * 1_000_000_000 / 30)).await;
        if video {
            render(&mut frame, width, height, tick);
            timeout(write_budget, pipe.write_all(&frame)).await??;
        } else {
            timeout(write_budget, pipe.write_all(&tone(tick))).await??;
        }
    }
    Ok(())
}

async fn take(dir: &Path, seconds: u32, width: usize, height: usize) {
    let id = getrandom::u64().unwrap();
    let video = format!(r"\\.\pipe\mvc-video-{id}");
    let audio = format!(r"\\.\pipe\mvc-audio-{id}");
    let start = Instant::now() + Duration::from_millis(500);
    let mut ff = tokio::process::Command::from(command("ffmpeg"));
    ff.current_dir(dir)
        .kill_on_drop(true)
        .stderr(Stdio::piped())
        .args([
            "-nostdin",
            "-hide_banner",
            "-loglevel",
            "error",
            "-n",
            "-thread_queue_size",
            "4",
            "-f",
            "rawvideo",
            "-pixel_format",
            "nv12",
            "-video_size",
            &format!("{width}x{height}"),
            "-framerate",
            "30",
            "-i",
            &video,
            "-thread_queue_size",
            "16",
            "-probesize",
            "32",
            "-analyzeduration",
            "1",
            "-f",
            "s16le",
            "-ar",
            "48000",
            "-ac",
            "2",
            "-i",
            &audio,
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-g",
            "120",
            "-sc_threshold",
            "0",
            "-bf",
            "0",
            "-c:a",
            "aac",
            "-f",
            "segment",
            "-segment_time",
            "4",
            "-reset_timestamps",
            "1",
            "part-%05d.mkv",
        ]);
    // Poll both servers before spawning the child. Neither pipe can wait for the other.
    // Parallel media tests compete for CPU. Check integrity here and enforce the
    // real-time deadline separately in the dedicated benchmark and stall test.
    let budget = if seconds == 600 {
        Duration::from_millis(250)
    } else {
        Duration::from_secs(5)
    };
    let (v, a, result) = tokio::join!(biased;
        send(video,seconds*30,true,width,height,start,budget),
        send(audio,seconds*30,false,width,height,start,budget),
        ff.output());
    let out = result.unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    v.unwrap();
    a.unwrap();
    eprintln!(
        "{seconds}s {width}x{height} finished in {:?}",
        start.elapsed()
    );
}

fn packet_count(file: &Path) -> u32 {
    let out = command("ffprobe")
        .args([
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-count_packets",
            "-show_entries",
            "stream=nb_read_packets",
            "-of",
            "csv=p=0",
        ])
        .arg(file)
        .output()
        .unwrap();
    assert!(out.status.success());
    String::from_utf8(out.stdout)
        .unwrap()
        .trim()
        .parse()
        .unwrap()
}

async fn verify(seconds: u32, width: usize, height: usize) {
    let dir = tempfile::tempdir().unwrap();
    timeout(
        Duration::from_secs(u64::from(seconds) + 10),
        take(dir.path(), seconds, width, height),
    )
    .await
    .expect("encoder pipes stalled");
    let mut total = 0;
    for part in 0..seconds.div_ceil(4) {
        let path = dir.path().join(format!("part-{part:05}.mkv"));
        total += packet_count(&path);
    }
    assert_eq!(total, seconds * 30);
    if seconds == 9 {
        confirm_recovery(dir.path());
    }
}

#[tokio::test]
async fn stalled_reader_cannot_block_the_writer_forever() {
    let name = format!(r"\\.\pipe\mvc-blocked-{}", getrandom::u64().unwrap());
    let sender = send(
        name.clone(),
        30,
        true,
        1920,
        1080,
        Instant::now(),
        Duration::from_millis(250),
    );
    let reader = async {
        let _client = tokio::net::windows::named_pipe::ClientOptions::new()
            .open(name)
            .unwrap();
        tokio::time::sleep(Duration::from_millis(500)).await;
    };
    let (result, ()) = tokio::join!(biased; sender,reader);
    assert_eq!(result.unwrap_err().kind(), io::ErrorKind::TimedOut);
}

#[tokio::test]
async fn paced_segment_boundaries() {
    verify(9, 320, 180).await;
}

#[tokio::test]
#[ignore = "ten-minute Windows 1080p30 encoder benchmark"]
async fn sustained_encoder() {
    verify(600, 1920, 1080).await;
}

fn confirm_recovery(dir: &Path) {
    use std::fs;
    // The last segment has no close record. Simulate a torn write and never
    // include that segment just because its filename exists.
    let tail = dir.join("part-00002.mkv");
    fs::OpenOptions::new()
        .write(true)
        .open(tail)
        .unwrap()
        .set_len(64)
        .unwrap();
    let mut manifest = String::new();
    for i in 0..2 {
        let name = format!("part-{i:05}.mkv");
        let frames = packet_count(&dir.join(&name));
        assert_eq!(frames, 120);
        manifest.push_str(&format!(
            "file '{name}'\nduration {:.9}\n",
            frames as f64 / 30.0
        ));
    }
    fs::write(dir.join("closed.txt"), manifest).unwrap();
    for format in ["mp4", "mkv"] {
        let path = dir.join(format!("recovered.{format}"));
        let out = command("ffmpeg")
            .current_dir(dir)
            .args([
                "-nostdin",
                "-v",
                "error",
                "-n",
                "-f",
                "concat",
                "-safe",
                "1",
                "-i",
                "closed.txt",
                "-c",
                "copy",
            ])
            .arg(&path)
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        assert_eq!(packet_count(&path), 240);
        let decoded = command("ffmpeg")
            .args(["-nostdin", "-v", "error", "-xerror", "-i"])
            .arg(&path)
            .args(["-map", "0:v:0", "-map", "0:a:0", "-f", "null", "-"])
            .output()
            .unwrap();
        assert!(
            decoded.status.success(),
            "{}",
            String::from_utf8_lossy(&decoded.stderr)
        );
    }
}
