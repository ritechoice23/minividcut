//! Pixel work for backgrounds that does not depend on files or threads: flat colours,
//! mirroring, and the blur. Kept here so it is built with full optimisation while developing.
use crate::compositor::Frame;

/// A flat colour as NV12 in the frame's own colour description.
pub fn fill(frame: &Frame, [r, g, b]: [u8; 3]) -> Vec<u8> {
    let (kr, kb) = if frame.bt709 { (0.2126f32, 0.0722f32) } else { (0.299, 0.114) };
    let kg = 1.0 - kr - kb;
    let (r, g, b) = (f32::from(r), f32::from(g), f32::from(b));
    let y = kr * r + kg * g + kb * b;
    let u = (b - y) / (2.0 * (1.0 - kb));
    let v = (r - y) / (2.0 * (1.0 - kr));
    let (y, u, v) = if frame.full_range {
        (y, 128.0 + u, 128.0 + v)
    } else {
        (16.0 + y * 219.0 / 255.0, 128.0 + u * 224.0 / 255.0, 128.0 + v * 224.0 / 255.0)
    };
    let pixels = frame.width * frame.height;
    let mut out = vec![y.round().clamp(0.0, 255.0) as u8; pixels];
    for _ in 0..pixels / 4 {
        out.extend([u.round().clamp(0.0, 255.0) as u8, v.round().clamp(0.0, 255.0) as u8]);
    }
    out
}

/// Mirrors an NV12 picture left to right.
pub fn flip(data: &[u8], width: usize, height: usize) -> Vec<u8> {
    let mut out = data.to_vec();
    for row in out[..width * height].chunks_exact_mut(width) {
        row.reverse();
    }
    for row in out[width * height..width * height * 3 / 2].chunks_exact_mut(width) {
        for pair in 0..width / 4 {
            let (left, right) = (pair * 2, width - pair * 2 - 2);
            for part in 0..2 {
                row.swap(left + part, right + part);
            }
        }
    }
    out
}

/// A blurred copy of the picture, made from a small version of it.
pub fn soften(frame: &Frame, amount: f64, out: &mut Vec<u8>) {
    let (width, height) = (frame.width, frame.height);
    let step = (6.0 + amount * 26.0) as usize;
    let (lw, lh) = ((width / step).max(2), (height / step).max(2));
    let luma = reduce(&frame.data[..width * height], (width, height), 1, (lw, lh));
    let colour = reduce(&frame.data[width * height..width * height * 3 / 2], (width / 2, height / 2), 2, (lw, lh));
    out.clear();
    out.resize(width * height * 3 / 2, 0);
    let (top, bottom) = out.split_at_mut(width * height);
    enlarge(&luma, (lw, lh), 1, (width, height), top);
    enlarge(&colour, (lw, lh), 2, (width / 2, height / 2), bottom);
}

/// Averages blocks of a plane with `parts` interleaved values, then softens the result once.
fn reduce(plane: &[u8], (w, h): (usize, usize), parts: usize, (lw, lh): (usize, usize)) -> Vec<u8> {
    let mut small = vec![0f32; lw * lh * parts];
    for ly in 0..lh {
        let (y0, y1) = (ly * h / lh, ((ly + 1) * h / lh).max(ly * h / lh + 1).min(h));
        for lx in 0..lw {
            let (x0, x1) = (lx * w / lw, ((lx + 1) * w / lw).max(lx * w / lw + 1).min(w));
            let (ys, xs) = (((y1 - y0) / 4).max(1), ((x1 - x0) / 4).max(1));
            let mut sum = [0u32; 2];
            let mut count = 0;
            for y in (y0..y1).step_by(ys) {
                for x in (x0..x1).step_by(xs) {
                    for part in 0..parts {
                        sum[part] += u32::from(plane[(y * w + x) * parts + part]);
                    }
                    count += 1;
                }
            }
            for part in 0..parts {
                small[(ly * lw + lx) * parts + part] = sum[part] as f32 / count.max(1) as f32;
            }
        }
    }
    // One pass of 3 × 3 averaging, so the blocks do not show.
    let mut soft = vec![0u8; small.len()];
    for ly in 0..lh {
        for lx in 0..lw {
            for part in 0..parts {
                let (mut sum, mut count) = (0.0, 0.0);
                for ny in ly.saturating_sub(1)..(ly + 2).min(lh) {
                    for nx in lx.saturating_sub(1)..(lx + 2).min(lw) {
                        sum += small[(ny * lw + nx) * parts + part];
                        count += 1.0;
                    }
                }
                soft[(ly * lw + lx) * parts + part] = (sum / count) as u8;
            }
        }
    }
    soft
}

/// Bilinear enlargement of a small plane, in two passes so each pixel costs two blends.
fn enlarge(small: &[u8], (lw, lh): (usize, usize), parts: usize, (w, h): (usize, usize), out: &mut [u8]) {
    let mut across = vec![0u8; lh * w * parts];
    for ly in 0..lh {
        for x in 0..w {
            let at = (((x as f32 + 0.5) * lw as f32 / w as f32) - 0.5).clamp(0.0, (lw - 1) as f32);
            let (x0, t) = (at as usize, at.fract());
            let x1 = (x0 + 1).min(lw - 1);
            for part in 0..parts {
                let (a, b) = (f32::from(small[(ly * lw + x0) * parts + part]), f32::from(small[(ly * lw + x1) * parts + part]));
                across[(ly * w + x) * parts + part] = (a + (b - a) * t) as u8;
            }
        }
    }
    let row = w * parts;
    for y in 0..h {
        let at = (((y as f32 + 0.5) * lh as f32 / h as f32) - 0.5).clamp(0.0, (lh - 1) as f32);
        let (y0, t) = (at as usize, at.fract());
        let y1 = (y0 + 1).min(lh - 1);
        let (a, b) = (&across[y0 * row..(y0 + 1) * row], &across[y1 * row..(y1 + 1) * row]);
        for ((value, &a), &b) in out[y * row..(y + 1) * row].iter_mut().zip(a).zip(b) {
            *value = (f32::from(a) + (f32::from(b) - f32::from(a)) * t) as u8;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(width: usize, height: usize) -> Frame {
        let mut data: Vec<u8> = (0..width * height).map(|i| (i % width * 255 / width) as u8).collect();
        data.extend(std::iter::repeat([100u8, 150u8]).take(width * height / 4).flatten());
        Frame { width, height, data, time: 0, bt709: true, full_range: false }
    }

    #[test]
    fn a_colour_fills_the_frame_in_the_frames_own_colours() {
        let mut flat = frame(16, 8);
        let white = fill(&flat, [255, 255, 255]);
        assert_eq!(white.len(), 16 * 8 * 3 / 2);
        assert_eq!((white[0], white[16 * 8], white[16 * 8 + 1]), (235, 128, 128));
        flat.full_range = true;
        assert_eq!(fill(&flat, [0, 0, 0])[0], 0);
        let red = fill(&frame(16, 8), [255, 0, 0]);
        assert!(red[16 * 8 + 1] > 200 && red[16 * 8] < 120);
    }

    #[test]
    fn flipping_twice_gives_the_picture_back_and_once_mirrors_it() {
        let original = frame(16, 8).data;
        let once = flip(&original, 16, 8);
        assert_eq!(once[0], original[15]);
        assert_eq!(once[15], original[0]);
        assert_eq!(flip(&once, 16, 8), original);
        // Colour pairs stay together: their order flips, the two halves of a pair do not.
        let mut data = original.clone();
        data[16 * 8..16 * 8 + 4].copy_from_slice(&[1, 2, 3, 4]);
        let flipped = flip(&data, 16, 8);
        assert_eq!(&flipped[16 * 8 + 12..16 * 8 + 16], &[3, 4, 1, 2]);
    }

    #[test]
    fn softening_keeps_the_size_and_loses_the_detail() {
        let mut sharp = frame(64, 32);
        for y in 0..32 {
            for x in 0..64 {
                sharp.data[y * 64 + x] = if (x / 2 + y / 2) % 2 == 0 { 20 } else { 230 };
            }
        }
        let mut soft = Vec::new();
        soften(&sharp, 0.5, &mut soft);
        assert_eq!(soft.len(), sharp.data.len());
        let spread = |data: &[u8]| i32::from(*data[..64 * 32].iter().max().unwrap()) - i32::from(*data[..64 * 32].iter().min().unwrap());
        assert!(spread(&soft) < 40, "{}", spread(&soft));
    }
}
