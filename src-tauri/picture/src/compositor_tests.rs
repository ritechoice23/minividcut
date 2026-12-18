use super::*;

fn solid(width: usize, height: usize, yuv: [u8; 3]) -> Frame {
    let mut data = vec![yuv[0]; frame_bytes(width, height)];
    for cell in data[width * height..].chunks_exact_mut(2) {
        cell.copy_from_slice(&yuv[1..]);
    }
    Frame { width, height, data, time: 0, bt709: true, full_range: false }
}

fn draw(layers: &[Layer], width: usize, height: usize) -> Vec<u8> {
    let mut out = vec![0; frame_bytes(width, height)];
    compose(&mut out, width, height, layers, &Painters::new(3));
    out
}

fn layer<'a>(frame: &'a Frame, tile: &'a Tile) -> Layer<'a> {
    Layer { frame: frame.view(), tile, look: Look::default() }
}

#[test]
fn an_unchanged_full_frame_copies_every_pixel() {
    let mut frame = solid(320, 180, [0; 3]);
    for (index, value) in frame.data.iter_mut().enumerate() {
        *value = 16 + (index * 7 % 219) as u8;
    }
    let tile = Tile::new("a");
    let out = draw(&[layer(&frame, &tile)], 320, 180);
    let worst = out.iter().zip(&frame.data).map(|(a, b)| a.abs_diff(*b)).max();
    assert_eq!(worst, Some(0));
}

#[test]
fn worker_count_never_changes_the_picture() {
    let mut frame = solid(640, 360, [90, 110, 140]);
    for (index, value) in frame.data[..640 * 360].iter_mut().enumerate() {
        *value = (index % 200) as u8 + 16;
    }
    let rect = Rect { x: 0.1, y: 0.1, w: 0.5, h: 0.6 };
    let tile = Tile { rect, circle: true, border: true, ..Tile::new("a") };
    let results = [1, 2, 5].map(|workers| {
        let mut out = vec![0; frame_bytes(426, 240)];
        compose(&mut out, 426, 240, &[layer(&frame, &tile)], &Painters::new(workers));
        out
    });
    assert!(results[0] == results[1] && results[1] == results[2]);
}

#[test]
fn side_by_side_tiles_stay_on_their_own_half() {
    let (a, b) = (solid(320, 180, [60, 100, 150]), solid(180, 320, [200, 150, 100]));
    let left = Tile { rect: Rect { x: 0.0, y: 0.0, w: 0.5, h: 1.0 }, ..Tile::new("a") };
    let right = Tile { rect: Rect { x: 0.5, y: 0.0, w: 0.5, h: 1.0 }, ..Tile::new("b") };
    let out = draw(&[layer(&a, &left), layer(&b, &right)], 640, 360);
    for row in out[..640 * 360].chunks_exact(640) {
        assert!(row[..320].iter().all(|&y| y == 60) && row[320..].iter().all(|&y| y == 200));
    }
}

#[test]
fn fit_leaves_empty_bars_and_fill_does_not() {
    let frame = solid(400, 400, [180, 128, 128]);
    let mut tile = Tile::new("a");
    assert!(draw(&[layer(&frame, &tile)], 640, 360)[..640 * 360].iter().all(|&y| y == 180));
    tile.fit = true;
    let out = draw(&[layer(&frame, &tile)], 640, 360);
    assert_eq!((out[0], out[320], out[639]), (BACKGROUND[0], 180, BACKGROUND[0]));
}

#[test]
fn a_circle_is_round_with_a_white_rim() {
    let frame = solid(400, 400, [60, 128, 128]);
    let tile = Tile { circle: true, border: true, ..Tile::new("a") };
    let out = draw(&[layer(&frame, &tile)], 400, 400);
    assert_eq!(out[0], BACKGROUND[0]);
    assert_eq!(out[200 * 400 + 200], 60);
    assert_eq!(out[200 * 400 + 1], 235);
}

#[test]
fn mirror_and_crop_pick_the_expected_side() {
    let mut frame = solid(320, 180, [40, 128, 128]);
    for row in frame.data[..320 * 180].chunks_exact_mut(320) {
        row[160..].fill(200);
    }
    let mirrored = Tile { mirror: true, ..Tile::new("a") };
    let out = draw(&[layer(&frame, &mirrored)], 320, 180);
    assert_eq!((out[10], out[310]), (200, 40));
    let right = Tile { zoom: 2.0, pan_x: 1.0, ..Tile::new("a") };
    assert!(draw(&[layer(&frame, &right)], 320, 180)[8..320].iter().all(|&y| y == 200));
}

#[test]
fn corrections_move_the_right_channel_and_reset_to_nothing() {
    let frame = solid(64, 64, [120, 120, 136]);
    let tile = Tile::new("a");
    let pixel = |look| {
        let out = draw(&[Layer { frame: frame.view(), tile: &tile, look }], 64, 64);
        (out[0], out[64 * 64], out[64 * 64 + 1])
    };
    let plain = pixel(Look::default());
    assert!(plain.0.abs_diff(120) <= 1 && plain.1.abs_diff(120) <= 1 && plain.2.abs_diff(136) <= 1);
    assert!(pixel(Look { exposure: 1.0, ..Look::default() }).0 > plain.0);
    assert!(pixel(Look { brightness: -30.0, ..Look::default() }).0 < plain.0);
    let grey = pixel(Look { saturation: -50.0, ..Look::default() });
    assert!(grey.1.abs_diff(128) <= 1 && grey.2.abs_diff(128) <= 1);
    let warm = pixel(Look { warmth: 40.0, ..Look::default() });
    assert!(warm.1 < plain.1 && warm.2 > plain.2);
}

#[test]
fn bt601_cameras_convert_to_bt709() {
    // Saturated red is (81, 90, 240) in BT.601 and (63, 102, 240) in BT.709.
    let frame = Frame { bt709: false, ..solid(64, 64, [81, 90, 240]) };
    let tile = Tile::new("a");
    let out = draw(&[layer(&frame, &tile)], 64, 64);
    for (got, want) in [(out[0], 63), (out[64 * 64], 102), (out[64 * 64 + 1], 240)] {
        assert!(got.abs_diff(want) <= 2, "{got} {want}");
    }
}

#[test]
fn screen_colours_survive_the_round_trip() {
    for colour in [[255u8, 255, 255], [0, 0, 0], [200, 40, 30], [20, 90, 220]] {
        let bgra: Vec<u8> = (0..16 * 16).flat_map(|_| [colour[2], colour[1], colour[0], 255]).collect();
        let mut nv12 = Vec::new();
        from_bgra(&bgra, 64, 16, 16, &mut nv12, &Painters::new(3));
        let rgb = to_rgb_pixels(&nv12, 16, 16);
        for (got, want) in rgb[..3].iter().zip(colour) {
            assert!(got.abs_diff(want) <= 3, "{:?} {colour:?}", &rgb[..3]);
        }
    }
}

#[test]
fn a_region_never_shows_anything_outside_it() {
    // A bright square in the middle of black, cropped to exactly that square.
    let mut frame = solid(320, 180, [16, 128, 128]);
    for row in frame.data[..320 * 180].chunks_exact_mut(320).skip(45).take(90) {
        row[80..240].fill(200);
    }
    let crop = Rect { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };
    for (zoom, pan) in [(1.0, 0.5), (2.5, 0.0), (2.5, 1.0)] {
        let tile = Tile { crop, zoom, pan_x: pan, pan_y: pan, ..Tile::new("a") };
        let out = draw(&[layer(&frame, &tile)], 160, 90);
        assert!(out[..160 * 90].iter().all(|&y| y == 200), "{zoom} {pan}");
    }
    // Fit keeps the shape of the region, not the shape of the whole source.
    let tile = Tile { crop: Rect { x: 0.375, w: 0.140_625, ..crop }, fit: true, ..Tile::new("a") };
    let out = draw(&[layer(&frame, &tile)], 320, 180);
    let lit = out[90 * 320..91 * 320].iter().filter(|&&y| y == 200).count();
    assert!((85..=95).contains(&lit), "{lit}");
}

#[test]
fn tone_and_balance_leave_black_and_white_alone() {
    let shade = |value: u8, look: Look| {
        let (frame, tile) = (solid(16, 16, [value, 128, 128]), Tile::new("a"));
        let out = draw(&[Layer { frame: frame.view(), tile: &tile, look }], 16, 16);
        (out[0], out[16 * 16], out[16 * 16 + 1])
    };
    let lifted = Look { shadows: 50.0, highlights: -50.0, ..Look::default() };
    assert_eq!((shade(16, lifted).0, shade(235, lifted).0), (16, 235));
    assert!(shade(70, lifted).0 > 80 && shade(190, lifted).0 < 180);
    for (shadows, highlights) in [(50.0, 50.0), (50.0, -50.0), (-50.0, 50.0), (-50.0, -50.0)] {
        let look = Look { shadows, highlights, ..Look::default() };
        let steps: Vec<_> = (16..=235).map(|value| shade(value, look).0).collect();
        assert!(steps.is_sorted(), "{shadows} {highlights}");
    }
    let warm_shadows = Look { balance: [[0.0, 1.0], [0.0; 2], [0.0; 2]], ..Look::default() };
    assert!(shade(40, warm_shadows).2 > 160);
    assert!(shade(230, warm_shadows).2.abs_diff(128) <= 1);
    assert_eq!(shade(120, Look { saturation: -50.0, ..Look::default() }), (120, 128, 128));
}

#[test]
fn automatic_balance_removes_a_colour_cast() {
    // A grey wall under warm light, with a little green in it.
    let bgra: Vec<u8> = (0..64 * 64).flat_map(|i| { let k = 60 + i % 80; [k as u8, (k as f64 * 1.12) as u8, (k as f64 * 1.2) as u8, 255] }).collect();
    let mut data = Vec::new();
    from_bgra(&bgra, 256, 64, 64, &mut data, &Painters::alone());
    let frame = Frame { width: 64, height: 64, data, time: 0, bt709: true, full_range: false };
    let look = neutralize(&frame.view(), Look { contrast: 10.0, ..Look::default() }).unwrap();
    assert!(look.warmth < -10.0 && look.tint > 0.0 && look.contrast == 10.0, "{look:?}");
    assert!(look.validate().is_ok());
    let tile = Tile::new("a");
    let rgb = to_rgb_pixels(&draw(&[Layer { frame: frame.view(), tile: &tile, look: Look { contrast: 0.0, ..look } }], 64, 64), 64, 64);
    let mean = |channel: usize| rgb.iter().skip(channel).step_by(3).map(|&v| f64::from(v)).sum::<f64>() / 4096.0;
    let (r, g, b) = (mean(0), mean(1), mean(2));
    assert!((r - b).abs() < 4.0 && (r - g).abs() < 4.0, "{r} {g} {b}");
    // Nothing to learn from a covered lens.
    assert_eq!(neutralize(&solid(64, 64, [16, 128, 128]).view(), Look::default()), None);
}

#[test]
#[ignore = "compositor timing on this machine"]
fn compositor_benchmark() {
    let (a, b) = (solid(1920, 1080, [90, 120, 130]), solid(1920, 1080, [160, 130, 120]));
    let balance = [[0.1, 0.0], [0.0, 0.1], [0.1, 0.1]];
    let look = Look { exposure: 0.3, brightness: 12.0, warmth: 5.0, shadows: 10.0, balance, ..Look::default() };
    let half = |x| Tile { rect: Rect { x, y: 0.0, w: 0.5, h: 1.0 }, ..Tile::new("a") };
    let (left, right, screen) = (half(0.0), half(0.5), Tile::new("b"));
    let rect = Rect { x: 0.7, y: 0.55, w: 0.23, h: 0.41 };
    let inset = Tile { rect, circle: true, border: true, ..Tile::new("a") };
    let scenes = [("side by side", [(&a, &left), (&b, &right)]), ("screen + inset", [(&b, &screen), (&a, &inset)])];
    for workers in [1, 2, 4, 6] {
        let painters = Painters::new(workers);
        for (name, tiles) in scenes {
            let mut out = vec![0; frame_bytes(1920, 1080)];
            let mut run = || {
                let start = std::time::Instant::now();
                compose(&mut out, 1920, 1080, &tiles.map(|(frame, tile)| Layer { frame: frame.view(), tile, look }), &painters);
                start.elapsed().as_secs_f64() * 1000.0
            };
            let mut times: Vec<_> = (0..200).map(|_| run()).collect();
            times.sort_by(f64::total_cmp);
            eprintln!("{name}, {workers} workers: p50 {:.2} p95 {:.2} max {:.2} ms", times[100], times[190], times[199]);
        }
    }
}

#[test]
#[ignore = "release timing for display conversion and composition, without capture or encoding"]
fn display_frame_budget() {
    let workers = std::thread::available_parallelism().map_or(2, |count| count.get() / 2).clamp(1, 6);
    let painters = Painters::new(workers);
    let screen = Tile::new("screen");
    let camera = solid(1920, 1080, [90, 120, 130]);
    let inset = Tile { rect: Rect { x: 0.7, y: 0.55, w: 0.23, h: 0.41 }, circle: true, ..Tile::new("camera") };
    for (w, h, fps) in [(1920, 1080, 60), (3840, 2160, 60), (7680, 4320, 30)] {
        let pixels = vec![127; w * h * 4];
        let mut frame = solid(w, h, [0; 3]);
        let mut out = vec![0; frame_bytes(w, h)];
        let mut samples = [Vec::new(), Vec::new()];
        for i in 0..65 {
            let start = std::time::Instant::now();
            from_bgra(&pixels, w * 4, w, h, &mut frame.data, &painters);
            let converted = std::time::Instant::now();
            compose(&mut out, w, h, &[layer(&frame, &screen), layer(&camera, &inset)], &painters);
            if i >= 5 {
                samples[0].push((converted - start).as_secs_f64() * 1000.0);
                samples[1].push(converted.elapsed().as_secs_f64() * 1000.0);
            }
        }
        for (name, mut times) in ["convert", "compose"].into_iter().zip(samples) {
            times.sort_by(f64::total_cmp);
            eprintln!("{h}p{fps} {workers} workers {name} p50 {:.2} p95 {:.2} ms", times[30], times[57]);
        }
    }
}

/// Does the conversion go faster when more cores work on it? A sum that is limited by
/// arithmetic scales with the workers; one limited by how fast memory can be read and
/// written flattens out early. Which it is decides whether hand-written SIMD is worth
/// anything here, so measure it rather than guess.
#[test]
#[ignore = "timing on this machine; prints numbers and checks nothing"]
fn does_the_conversion_scale_with_cores() {
    for (w, h) in [(1920, 1080), (3840, 2160), (7680, 4320)] {
        let pixels = vec![127; w * h * 4];
        let mut frame = solid(w, h, [0; 3]);
        let mut best = 0.0f64;
        eprintln!("\n{w} x {h}, {} MB in and {} MB out a frame", w * h * 4 / 1_000_000, frame_bytes(w, h) / 1_000_000);
        for workers in [1, 2, 4, 6] {
            let painters = Painters::new(workers);
            let mut times: Vec<f64> = Vec::new();
            for i in 0..45 {
                let start = std::time::Instant::now();
                from_bgra(&pixels, w * 4, w, h, &mut frame.data, &painters);
                if i >= 5 {
                    times.push(start.elapsed().as_secs_f64() * 1000.0);
                }
            }
            times.sort_by(f64::total_cmp);
            let (p50, rate) = (times[20], (w * h * 4 + frame_bytes(w, h)) as f64 / times[20] / 1e6);
            if workers == 1 {
                best = p50;
            }
            eprintln!("  {workers} workers: p50 {p50:.2} ms, {:.1}x of one, {rate:.1} GB/s touched", best / p50);
        }
    }
}

/// The same question for the compositor, on the scene the engine measurement used: two
/// cameras scaled up side by side, so the sideways resampling runs rather than the
/// straight copy a full-size screen takes.
#[test]
#[ignore = "timing on this machine; prints numbers and checks nothing"]
fn does_composing_scale_with_cores() {
    let (a, b) = (solid(1920, 1080, [90, 120, 130]), solid(1920, 1080, [160, 130, 120]));
    let half = |x| Tile { rect: Rect { x, y: 0.0, w: 0.5, h: 1.0 }, ..Tile::new("a") };
    let (left, right) = (half(0.0), half(0.5));
    for (w, h) in [(1920, 1080), (3840, 2160), (7680, 4320)] {
        let mut out = vec![0; frame_bytes(w, h)];
        let mut best = 0.0f64;
        eprintln!("\n{w} x {h}, two 1080p cameras scaled side by side");
        for workers in [1, 2, 4, 6] {
            let painters = Painters::new(workers);
            let layers = [layer(&a, &left), layer(&b, &right)];
            let mut times: Vec<f64> = Vec::new();
            for i in 0..45 {
                let start = std::time::Instant::now();
                compose(&mut out, w, h, &layers, &painters);
                if i >= 5 {
                    times.push(start.elapsed().as_secs_f64() * 1000.0);
                }
            }
            times.sort_by(f64::total_cmp);
            let p50 = times[20];
            if workers == 1 {
                best = p50;
            }
            eprintln!("  {workers} workers: p50 {p50:.2} ms, {:.1}x of one", best / p50);
        }
    }
}

/// The conversion compiled with AVX2 against the same code on the baseline instruction
/// set. Run alternately in one process: this machine has enough else going on that two
/// separate runs cannot be compared, and the minimum of many tries is the one least
/// spoiled by whatever else wanted the cores.
#[test]
#[ignore = "timing on this machine; prints numbers and checks nothing"]
fn avx2_against_the_baseline_for_the_conversion() {
    let painters = Painters::new(6);
    for (w, h) in [(1920, 1080), (3840, 2160), (7680, 4320)] {
        let pixels: Vec<u8> = (0..w * h * 4).map(|i| (i * 37 % 251) as u8).collect();
        let (mut fast, mut plain) = (solid(w, h, [0; 3]), solid(w, h, [0; 3]));
        let (mut quick, mut slow) = (Vec::new(), Vec::new());
        for i in 0..40 {
            let start = std::time::Instant::now();
            from_bgra(std::hint::black_box(&pixels), w * 4, w, h, &mut fast.data, &painters);
            let with_avx2 = start.elapsed().as_secs_f64() * 1000.0;
            let start = std::time::Instant::now();
            from_bgra_plain(std::hint::black_box(&pixels), w * 4, w, h, &mut plain.data, &painters);
            let baseline = start.elapsed().as_secs_f64() * 1000.0;
            if i >= 5 {
                quick.push(with_avx2);
                slow.push(baseline);
            }
        }
        assert_eq!(fast.data, plain.data, "the two instruction sets disagreed about the picture");
        for list in [&mut quick, &mut slow] {
            list.sort_by(f64::total_cmp);
        }
        eprintln!(
            "{h}p: avx2 {:.2} ms best, {:.2} median | baseline {:.2} best, {:.2} median | {:+.1}%",
            quick[0], quick[17], slow[0], slow[17], (quick[0] - slow[0]) / slow[0] * 100.0
        );
    }
}
