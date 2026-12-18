//! Diagnostics never transmit anything. Only generated pictures and tones reach disk.
//! Format results from an allowlist: native errors can contain paths or device names.
use super::{
    audio, camera, devices,
    feed::{Line, Reason, Status},
    fixtures::{render, tone},
    take::Take,
    writer::{Container, Profile, Writer},
};
use std::{
    fmt::Write,
    sync::Arc,
    time::{Duration, Instant},
};

fn pipeline() -> Result<(), &'static str> {
    let dir = tempfile::tempdir().map_err(|_| "temporary storage unavailable")?;
    let profile = Profile {
        width: 320,
        height: 180,
        fps: 30,
        megabits: 1,
    };
    let take = Take::create(dir.path(), "Check", Container::Mp4, profile, "libx264").map_err(|_| "cannot create a take")?;
    let writer =
        Writer::start(&take.folder, &profile, super::writer::SOFTWARE, &[]).map_err(|_| "encoder startup failed")?;
    for tick in 0..150 {
        let mut data = vec![0; 320 * 180 * 3 / 2];
        render(&mut data, 320, 180, tick);
        if writer.push(Arc::new(data), tone(tick).to_vec(), vec![]).is_err() {
            writer.abort();
            return Err("encoder stopped while writing");
        }
    }
    writer.finish(Duration::from_secs(25)).map_err(|_| "encoder did not finish")?;
    let saved = take.publish(Some(150)).map_err(|_| "MP4 verification failed")?;
    if saved.bytes == 0 || (saved.duration - 5.).abs() > 0.1 || saved.note.is_some() {
        return Err("unexpected output duration or incomplete recording");
    }
    let decoded = crate::video::command("ffmpeg")
        .args(["-v", "error", "-xerror", "-i"])
        .arg(saved.path)
        .args(["-map", "0:v:0", "-map", "0:a:0", "-f", "null", "-"])
        .output()
        .map_err(|_| "could not start playback check")?;
    if !decoded.status.success() {
        return Err("picture or sound could not be decoded");
    }
    Ok(())
}

fn inspect(line: &Line) -> &'static str {
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(2) && line.failure().is_none() {
        std::thread::sleep(Duration::from_millis(40))
    }
    let status = line.status(true);
    line.stop();
    if !line.wait(Duration::from_secs(3)) {
        return "device did not close in time";
    }
    match line.failure().map(|f| f.reason) {
        Some(Reason::Busy) => "busy, close other capture apps",
        Some(Reason::Denied) => "permission denied, check privacy settings",
        Some(Reason::Lost) => "disconnected",
        Some(Reason::Failed) => "could not open device",
        None if status == Status::Live => "ok",
        None => "no recent samples",
    }
}
fn describe_device(input: &devices::Input, index: usize, summary: &str, elapsed: u128) -> String {
    // Neither the endpoint key nor the human-readable label belongs in a public report.
    format!(
        "{} {} ({:.12}) - {} ({} ms)",
        input.kind,
        index + 1,
        input.id,
        summary,
        elapsed
    )
}
pub(super) fn report(hardware: bool) -> String {
    let mut out = format!(
        "MiniVidCut {} / {} {} / {}\n",
        env!("CARGO_PKG_VERSION"),
        std::env::consts::OS,
        std::env::consts::ARCH,
        super::platform::description()
    );
    let caps = devices::recording_capabilities();
    let _ = writeln!(
        out,
        "Available - camera {}, microphone {}, screen {}, system sound {}, monitor {}, phone {}",
        caps.camera, caps.microphone, caps.screen, caps.system_audio, caps.monitoring, caps.phone
    );
    let start = Instant::now();
    let result = pipeline().err().unwrap_or("ok");
    let _ = writeln!(
        out,
        "5 s MP4 with sound (libx264) - {} ({} ms)",
        result,
        start.elapsed().as_millis()
    );
    if hardware {
        let start = Instant::now();
        let Ok(inventory) = devices::scan() else {
            out.push_str("Device scan failed");
            return out;
        };
        let _ = writeln!(
            out,
            "Device scan - {} inputs ({} ms)",
            inventory.inputs.len(),
            start.elapsed().as_millis()
        );
        for (index, input) in inventory.inputs.iter().enumerate() {
            let start = Instant::now();
            let summary = if input.kind == "camera" {
                inspect(&camera::open(input.path.clone(), 720, 30).line)
            } else {
                inspect(&audio::listen(Some(input.path.clone()), false).line)
            };
            let _ = writeln!(out, "{}", describe_device(input, index, summary, start.elapsed().as_millis()));
        }
    } else {
        out.push_str("Camera and microphone check skipped.")
    }
    out
}
#[test]
fn checks_a_real_mp4_without_including_private_details() {
    let result = report(false);
    assert!(result.contains("(libx264) - ok"), "{result}");
    let input = devices::Input {
        id: "abc123def456deadbeef".into(),
        kind: "camera",
        name: "Private Name".into(),
        path: "/home/private/192.168.1.3".into(),
    };
    assert_eq!(describe_device(&input, 0, "ok", 10), "camera 1 (abc123def456) - ok (10 ms)");
    for forbidden in ["/home/", "192.168.", "Private Name", "\\", "file://", "@"] {
        assert!(!result.contains(forbidden))
    }
}
