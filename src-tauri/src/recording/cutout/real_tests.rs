//! Runs the whole thing on real footage. Needs the network (models and runtime are
//! downloaded into `MINIVIDCUT_CUTOUT_TEST_ROOT`, and kept for next time) and a video in
//! `MINIVIDCUT_CUTOUT_TEST_VIDEO`, so it is ignored unless asked for:
//! `cargo test --lib real_footage -- --ignored --nocapture`.
use super::{
    backdrop::Library,
    catalog,
    install,
    settings::{Backdrop, Cutout, Mode},
    stage::Stage,
};
use crate::recording::{clock::SECOND, compositor::{to_rgb_pixels, Frame}, feed::VideoFeed};
use std::{io::Read, path::PathBuf, sync::Arc, time::{Duration, Instant}};

fn decode(video: &str, from: u32, count: usize) -> Vec<Vec<u8>> {
    let (width, height) = (1920usize, 1080usize);
    let mut child = crate::video::command("ffmpeg")
        .args(["-nostdin", "-loglevel", "error", "-ss", &from.to_string(), "-i", video, "-frames:v", &count.to_string()])
        .args(["-vf", "scale=1920:1080,format=nv12", "-f", "rawvideo", "-pix_fmt", "nv12", "pipe:1"])
        .stdout(std::process::Stdio::piped())
        .spawn()
        .unwrap();
    let mut out = child.stdout.take().unwrap();
    let mut frames = Vec::new();
    loop {
        let mut data = vec![0u8; width * height * 3 / 2];
        if out.read_exact(&mut data).is_err() {
            break;
        }
        frames.push(data);
    }
    frames
}

fn save(path: &std::path::Path, frame: &Frame) {
    let rgb = to_rgb_pixels(&frame.data, frame.width, frame.height);
    let (w, h) = (frame.width / 2, frame.height / 2);
    let mut small = Vec::with_capacity(w * h * 3);
    for y in 0..h {
        for x in 0..w {
            small.extend_from_slice(&rgb[(y * 2 * frame.width + x * 2) * 3..][..3]);
        }
    }
    let file = std::fs::File::create(path).unwrap();
    let mut encoder = png::Encoder::new(file, w as u32, h as u32);
    encoder.set_color(png::ColorType::Rgb);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.write_header().unwrap().write_image_data(&small).unwrap();
}

#[test]
#[ignore]
fn real_footage() {
    let root = PathBuf::from(std::env::var("MINIVIDCUT_CUTOUT_TEST_ROOT").expect("a folder for the downloads"));
    let video = std::env::var("MINIVIDCUT_CUTOUT_TEST_VIDEO").expect("a video");
    let pictures = root.join("pictures");
    std::fs::create_dir_all(&pictures).unwrap();
    let only: Vec<String> = std::env::var("MINIVIDCUT_CUTOUT_TEST_ONLY").map(|text| text.split(',').map(str::to_string).collect()).unwrap_or_default();
    for model in &catalog::MODELS {
        if !only.is_empty() && !only.iter().any(|id| id == model.id) {
            continue;
        }
        let started = Instant::now();
        install::install(&root, model, &|text| if text.ends_with("100%") { eprintln!("  {text}") }).unwrap();
        eprintln!("{}: installed in {:.1}s", model.name, started.elapsed().as_secs_f32());
    }
    let source = decode(&video, 5, 90);
    assert!(source.len() >= 60, "decoded {}", source.len());
    eprintln!("decoded {} frames", source.len());
    let library = Arc::new(Library::open(root.join("backdrops")));
    let step = SECOND / 30;
    for model in &catalog::MODELS {
        if !only.is_empty() && !only.iter().any(|id| id == model.id) {
            continue;
        }
        for cpu in [false, true] {
            if cpu { std::env::set_var("MINIVIDCUT_CUTOUT_CPU", "1") } else { std::env::remove_var("MINIVIDCUT_CUTOUT_CPU") }
            if !cpu && !model.gpu {
                continue;
            }
            let feed = VideoFeed::new(true);
            let settings = Cutout { mode: Mode::Ai, model: model.id.into(), backdrop: Backdrop::Colour { colour: [255, 0, 255] }, ..Cutout::default() };
            let stage = Stage::start(feed.clone(), settings, root.clone(), library.clone());
            let label = format!("{}-{}", model.id, if cpu { "cpu" } else { "card" });
            let (mut spent, mut count, mut shown) = (Vec::new(), 0usize, Vec::<Arc<Frame>>::new());
            let begin = Instant::now();
            // Frames go in at the camera's pace and are drawn a short while later, as the
            // recorder does, going forwards and then backwards through the clip.
            let order: Vec<usize> = (0..source.len()).chain((0..source.len()).rev()).chain(0..source.len()).collect();
            for (n, &at) in order.iter().enumerate() {
                let time = n as i64 * step + 1_000_000;
                feed.push(Frame { width: 1920, height: 1080, data: source[at].clone(), time, bt709: true, full_range: false });
                std::thread::sleep(Duration::from_micros(33_000));
                if n >= 6 {
                    let wanted = time - SECOND * 15 / 100;
                    let frame = feed.frame(Some(wanted)).unwrap();
                    let timer = Instant::now();
                    let out = stage.render(&frame, false);
                    if !Arc::ptr_eq(&out, &frame) {
                        spent.push(timer.elapsed().as_secs_f32() * 1000.0);
                        shown.push(out);
                        count += 1;
                    }
                }
            }
            let status = stage.status();
            spent.sort_by(|a, b| a.partial_cmp(b).unwrap());
            let mean = spent.iter().sum::<f32>() / spent.len().max(1) as f32;
            let p95 = spent.get(spent.len() * 95 / 100).copied().unwrap_or(0.0);
            // How much the new background changes between frames where the picture did not.
            let mut moved = 0u64;
            let mut total = 0u64;
            let (mut low_moved, mut low_total) = (0u64, 0u64);
            for pair in shown.windows(2) {
                let (a, b) = (&pair[0], &pair[1]);
                for i in (0..1920 * 1080).step_by(7) {
                    if i % 1920 > 1500 {
                        total += 1;
                        moved += u64::from(a.data[i].abs_diff(b.data[i]) > 12);
                    }
                    // The lower part of the picture, where a dark room made a model waver.
                    if i / 1920 > 700 {
                        low_total += 1;
                        low_moved += u64::from(a.data[i].abs_diff(b.data[i]) > 40);
                    }
                }
            }
            eprintln!("  lower-picture jumps {:.3}%", 100.0 * low_moved as f64 / low_total.max(1) as f64);
            eprintln!(
                "{label}: {count} frames drawn, draw mean {mean:.1} ms p95 {p95:.1} ms; cutout {:?} {} ms/outline at {} a second, level {}, card {}, took {:.1}s; right-edge flips {:.4}%",
                status.state, status.ms.round(), status.rate, status.level, status.on_card, begin.elapsed().as_secs_f32(), 100.0 * moved as f64 / total.max(1) as f64
            );
            if !status.message.is_empty() {
                eprintln!("  note: {}", status.message);
            }
            for (name, index) in [("a", shown.len() / 5), ("b", shown.len() * 3 / 5)] {
                if let Some(frame) = shown.get(index) {
                    save(&pictures.join(format!("{label}-{name}.png")), frame);
                }
            }
            drop(stage);
            std::thread::sleep(Duration::from_millis(300));
        }
    }
}
