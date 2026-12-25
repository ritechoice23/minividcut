//! Turns what a model says about one small picture into a steady, clean outline of the
//! person that can be laid over a full-size one.
//!
//! Everything here works on a small grid (about a quarter of the picture) so that the
//! cost does not depend on the camera: a model's answer is smoothed over time, stray blobs
//! are dropped, the edge is shaped, and a guided filter finds the outline's real position
//! using the picture's own brightness, so edges are sharp at full size.
use crate::compositor::Frame;

/// The grid every outline is kept on: about a quarter of the picture, never wider than 480.
pub fn grid_for(width: usize, height: usize) -> (usize, usize) {
    let w = (width / 4).clamp(16, 480);
    let h = (w * height / width.max(1)).max(9);
    (w, h)
}

/// A picture sampled down to the grid, in YUV, so nothing is converted at full size.
#[derive(Default)]
pub struct Small {
    pub w: usize,
    pub h: usize,
    pub y: Vec<u8>,
    pub u: Vec<u8>,
    pub v: Vec<u8>,
}

/// Averages up to 3 × 3 luma samples inside each cell, and takes the nearest chroma.
pub fn sample_yuv(frame: &Frame, (w, h): (usize, usize), out: &mut Small) {
    let (width, height) = (frame.width, frame.height);
    out.w = w;
    out.h = h;
    out.y.resize(w * h, 0);
    out.u.resize(w * h, 128);
    out.v.resize(w * h, 128);
    let luma = &frame.data[..width * height];
    let chroma = &frame.data[width * height..width * height * 3 / 2];
    // The samples within a cell are spread evenly so a cell of any size is covered.
    let steps = |cell: f32| (cell.round() as usize).clamp(1, 3);
    let (cw, ch) = (width as f32 / w as f32, height as f32 / h as f32);
    let (sx, sy) = (steps(cw), steps(ch));
    for gy in 0..h {
        let y0 = gy as f32 * ch;
        let cy = (((y0 + ch / 2.0) as usize).min(height - 1)) / 2;
        for gx in 0..w {
            let x0 = gx as f32 * cw;
            let mut sum = 0u32;
            for j in 0..sy {
                let y = ((y0 + (j as f32 + 0.5) * ch / sy as f32) as usize).min(height - 1);
                let row = &luma[y * width..(y + 1) * width];
                for i in 0..sx {
                    let x = ((x0 + (i as f32 + 0.5) * cw / sx as f32) as usize).min(width - 1);
                    sum += u32::from(row[x]);
                }
            }
            let cx = (((x0 + cw / 2.0) as usize).min(width - 1)) / 2;
            let at = gy * w + gx;
            out.y[at] = (sum / (sx * sy) as u32) as u8;
            let pair = cy * width + cx * 2;
            out.u[at] = chroma[pair];
            out.v[at] = chroma[pair + 1];
        }
    }
}

/// A region of the picture, as shares of its width and height.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Region {
    pub x0: f32,
    pub y0: f32,
    pub x1: f32,
    pub y1: f32,
}

impl Region {
    pub const WHOLE: Self = Self { x0: 0.0, y0: 0.0, x1: 1.0, y1: 1.0 };
    pub fn area(&self) -> f32 {
        (self.x1 - self.x0) * (self.y1 - self.y0)
    }
}

/// The part of the picture a model sees, as planar red, green and blue between 0 and 1.
pub fn sample_rgb(frame: &Frame, region: Region, (w, h): (usize, usize), out: &mut Vec<f32>) {
    let (width, height) = (frame.width, frame.height);
    out.resize(3 * w * h, 0.0);
    let luma = &frame.data[..width * height];
    let chroma = &frame.data[width * height..width * height * 3 / 2];
    let (kr, kb) = if frame.bt709 { (0.2126f32, 0.0722f32) } else { (0.299, 0.114) };
    let kg = 1.0 - kr - kb;
    let (ys, yo, cs) = if frame.full_range { (1.0, 0.0, 1.0) } else { (255.0 / 219.0, 16.0, 255.0 / 224.0) };
    let (rx, ry) = ((region.x1 - region.x0) * width as f32, (region.y1 - region.y0) * height as f32);
    let (ox, oy) = (region.x0 * width as f32, region.y0 * height as f32);
    let (cw, ch) = (rx / w as f32, ry / h as f32);
    let (sx, sy) = ((cw.round() as usize).clamp(1, 3), (ch.round() as usize).clamp(1, 3));
    let plane = w * h;
    for gy in 0..h {
        let y0 = oy + gy as f32 * ch;
        let cy = (((y0 + ch / 2.0) as usize).min(height - 1)) / 2;
        for gx in 0..w {
            let x0 = ox + gx as f32 * cw;
            let mut sum = 0u32;
            for j in 0..sy {
                let y = ((y0 + (j as f32 + 0.5) * ch / sy as f32) as usize).min(height - 1);
                for i in 0..sx {
                    let x = ((x0 + (i as f32 + 0.5) * cw / sx as f32) as usize).min(width - 1);
                    sum += u32::from(luma[y * width + x]);
                }
            }
            let cx = (((x0 + cw / 2.0) as usize).min(width - 1)) / 2;
            let pair = cy * width + cx * 2;
            let y = ys * (sum as f32 / (sx * sy) as f32 - yo);
            let u = cs * (f32::from(chroma[pair]) - 128.0);
            let v = cs * (f32::from(chroma[pair + 1]) - 128.0);
            let r = y + 2.0 * (1.0 - kr) * v;
            let b = y + 2.0 * (1.0 - kb) * u;
            let g = (y - kr * r - kb * b) / kg;
            let at = gy * w + gx;
            out[at] = (r / 255.0).clamp(0.0, 1.0);
            out[plane + at] = (g / 255.0).clamp(0.0, 1.0);
            out[2 * plane + at] = (b / 255.0).clamp(0.0, 1.0);
        }
    }
}

/// Bilinear resize of one plane.
pub fn resize(src: &[f32], (sw, sh): (usize, usize), (dw, dh): (usize, usize), out: &mut Vec<f32>) {
    out.resize(dw * dh, 0.0);
    if (sw, sh) == (dw, dh) {
        out.copy_from_slice(&src[..dw * dh]);
        return;
    }
    let (fx, fy) = (sw as f32 / dw as f32, sh as f32 / dh as f32);
    for y in 0..dh {
        let sy = ((y as f32 + 0.5) * fy - 0.5).clamp(0.0, (sh - 1) as f32);
        let (y0, ty) = (sy as usize, sy.fract());
        let y1 = (y0 + 1).min(sh - 1);
        for x in 0..dw {
            let sx = ((x as f32 + 0.5) * fx - 0.5).clamp(0.0, (sw - 1) as f32);
            let (x0, tx) = (sx as usize, sx.fract());
            let x1 = (x0 + 1).min(sw - 1);
            let top = src[y0 * sw + x0] * (1.0 - tx) + src[y0 * sw + x1] * tx;
            let bottom = src[y1 * sw + x0] * (1.0 - tx) + src[y1 * sw + x1] * tx;
            out[y * dw + x] = top * (1.0 - ty) + bottom * ty;
        }
    }
}

/// Puts a model's answer for one region of the picture onto the whole grid, zero elsewhere.
pub fn place(answer: &[f32], size: (usize, usize), region: Region, (gw, gh): (usize, usize), out: &mut Vec<f32>, scratch: &mut Vec<f32>) {
    if region == Region::WHOLE {
        resize(answer, size, (gw, gh), out);
        return;
    }
    let x0 = ((region.x0 * gw as f32).round() as usize).min(gw - 1);
    let y0 = ((region.y0 * gh as f32).round() as usize).min(gh - 1);
    let x1 = ((region.x1 * gw as f32).round() as usize).clamp(x0 + 1, gw);
    let y1 = ((region.y1 * gh as f32).round() as usize).clamp(y0 + 1, gh);
    resize(answer, size, (x1 - x0, y1 - y0), scratch);
    out.clear();
    out.resize(gw * gh, 0.0);
    for y in y0..y1 {
        out[y * gw + x0..y * gw + x1].copy_from_slice(&scratch[(y - y0) * (x1 - x0)..(y - y0 + 1) * (x1 - x0)]);
    }
}

/// Keeps the outline from shimmering. Where the picture has not changed, the outline barely
/// does either; where the person moves, it follows at once.
#[derive(Default)]
pub struct Temporal {
    alpha: Vec<f32>,
    luma: Vec<u8>,
}

impl Temporal {
    pub fn reset(&mut self) {
        self.alpha.clear();
        self.luma.clear();
    }

    pub fn apply(&mut self, raw: &mut [f32], luma: &[u8]) {
        if self.alpha.len() != raw.len() {
            self.alpha = raw.to_vec();
            self.luma = luma.to_vec();
            return;
        }
        for i in 0..raw.len() {
            let before = self.alpha[i];
            let change = (raw[i] - before).abs();
            let moved = (i16::from(luma[i]) - i16::from(self.luma[i])).abs();
            let follow = if moved < 7 {
                // The picture here has not changed, so the person has not either, however the
                // model wavers: only a lasting disagreement gets through, and slowly, which
                // averages a flicker out instead of following it.
                0.12
            } else if change < 0.1 {
                0.4
            } else {
                (0.55 + change).min(1.0)
            };
            raw[i] = before + (raw[i] - before) * follow;
        }
        self.alpha.copy_from_slice(raw);
        // The remembered picture moves slowly too, so a slow change still counts as one.
        for (kept, now) in self.luma.iter_mut().zip(luma) {
            let (a, b) = (i16::from(*kept), i16::from(*now));
            *kept = (a + (b - a).clamp(-3, 3)) as u8;
        }
    }
}

/// How far the softened brightness of a cell may drift (out of 255) before it counts as
/// movement. Camera noise stays well under this once it is averaged over a few cells.
const STILL: f32 = 6.0;

/// The last word on the outline, after every cleaning step. Those steps cut at a threshold,
/// so a pixel near it can flip on and off from one outline to the next even after `Temporal`
/// has smoothed what the model said. Here a part of the picture that has not moved keeps the
/// outline it had: tiny changes are ignored and larger ones are let in slowly. The guided
/// filter's coefficients are held the same way, so the edge does not shimmer either. Where
/// the person moves, everything follows at once.
#[derive(Default)]
pub struct Settle {
    alpha: Vec<f32>,
    a: Vec<f32>,
    b: Vec<f32>,
    /// The softened brightness the picture is compared with. It drifts towards the picture
    /// slowly, so a slow movement still adds up to one.
    luma: Vec<f32>,
    still: Vec<bool>,
    moving: Vec<bool>,
    guide: Vec<f32>,
    soft: Vec<f32>,
    tmp: Vec<f32>,
}

impl Settle {
    pub fn reset(&mut self) {
        self.alpha.clear();
        self.a.clear();
        self.b.clear();
        self.luma.clear();
    }

    /// Settles the shaped outline in place. `luma` is the picture on the same grid.
    pub fn apply(&mut self, alpha: &mut [f32], luma: &[u8], w: usize, h: usize) {
        let n = w * h;
        self.guide.clear();
        self.guide.extend(luma.iter().map(|&value| f32::from(value)));
        box_filter(&self.guide, w, h, 1, &mut self.tmp, &mut self.soft);
        if self.alpha.len() != n || self.luma.len() != n {
            self.alpha = alpha.to_vec();
            self.luma = self.soft.clone();
            self.still.clear();
            self.still.resize(n, false);
            self.a.clear();
            self.b.clear();
            return;
        }
        self.moving.clear();
        self.moving.extend(self.soft.iter().zip(&self.luma).map(|(now, kept)| (now - kept).abs() >= STILL));
        // A cell next to movement counts as moving too: the edge of a moving person is where
        // the outline has to keep up.
        self.still.clear();
        self.still.resize(n, true);
        for y in 0..h {
            for x in 0..w {
                if self.moving[y * w + x] {
                    for ny in y.saturating_sub(1)..(y + 2).min(h) {
                        for nx in x.saturating_sub(1)..(x + 2).min(w) {
                            self.still[ny * w + nx] = false;
                        }
                    }
                }
            }
        }
        for i in 0..n {
            let before = self.alpha[i];
            let change = (alpha[i] - before).abs();
            let follow = if self.still[i] {
                if change < 0.06 { 0.0 } else { 0.1 }
            } else {
                (0.5 + change).min(1.0)
            };
            let mut value = before + (alpha[i] - before) * follow;
            if value < 0.02 {
                value = 0.0;
            } else if value > 0.98 {
                value = 1.0;
            }
            alpha[i] = value;
        }
        self.alpha.copy_from_slice(alpha);
        for (kept, now) in self.luma.iter_mut().zip(&self.soft) {
            // Where it moved, the new picture is the one to compare with next time.
            *kept = if (now - *kept).abs() >= STILL { *now } else { *kept + (now - *kept).clamp(-1.5, 1.5) };
        }
    }

    /// Holds the guided filter's coefficients where the picture is still. Call after `apply`.
    pub fn coefficients(&mut self, a: &mut [f32], b: &mut [f32]) {
        let n = a.len();
        if self.a.len() != n || self.b.len() != n || self.still.len() != n {
            self.a = a.to_vec();
            self.b = b.to_vec();
            return;
        }
        for i in 0..n {
            if self.still[i] {
                a[i] = self.a[i] + (a[i] - self.a[i]) * 0.12;
                b[i] = self.b[i] + (b[i] - self.b[i]) * 0.12;
            }
        }
        self.a.copy_from_slice(a);
        self.b.copy_from_slice(b);
    }
}

fn smoothstep(low: f32, high: f32, value: f32) -> f32 {
    let t = ((value - low) / (high - low)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// Pushes the outline in or out and sets how gradual it is.
pub fn shape(alpha: &mut [f32], edge: f64, softness: f64) {
    // Leaning towards keeping: a little original colour at the hair is better than a hole.
    let centre = 0.42 - 0.2 * edge as f32;
    let width = 0.06 + 0.3 * softness as f32;
    for value in alpha {
        *value = smoothstep(centre - width, centre + width, *value);
        // The ends are snapped, so nothing is left faintly visible and nothing flickers there.
        if *value < 0.02 {
            *value = 0.0;
        } else if *value > 0.98 {
            *value = 1.0;
        }
    }
}

/// Drops the parts of the outline that are not connected to the main part of the person: a
/// stray blob on the wall, the arm of a microphone stand.
pub fn keep_main(alpha: &mut [f32], w: usize, h: usize, labels: &mut Vec<u32>, stack: &mut Vec<usize>) {
    labels.clear();
    labels.resize(w * h, 0);
    let mut areas = vec![0usize];
    for start in 0..w * h {
        if alpha[start] < 0.5 || labels[start] != 0 {
            continue;
        }
        let label = areas.len() as u32;
        let mut area = 0;
        labels[start] = label;
        stack.push(start);
        while let Some(at) = stack.pop() {
            area += 1;
            let (x, y) = (at % w, at / w);
            let mut visit = |next: usize| {
                if alpha[next] >= 0.5 && labels[next] == 0 {
                    labels[next] = label;
                    stack.push(next);
                }
            };
            if x > 0 { visit(at - 1); }
            if x + 1 < w { visit(at + 1); }
            if y > 0 { visit(at - w); }
            if y + 1 < h { visit(at + w); }
        }
        areas.push(area);
    }
    let largest = areas.iter().copied().max().unwrap_or(0);
    if largest == 0 {
        alpha.fill(0.0);
        return;
    }
    // Hands and shoulders are separate pieces for a moment; a stray mark is much smaller.
    let least = (largest / 12).max(4);
    let keep: Vec<bool> = areas.iter().map(|&area| area >= least).collect();
    // Anything within a few cells of a kept piece stays, so its soft edge is not cut.
    let mut near = vec![false; w * h];
    for y in 0..h {
        for x in 0..w {
            if keep[labels[y * w + x] as usize] && labels[y * w + x] != 0 {
                for ny in y.saturating_sub(3)..(y + 4).min(h) {
                    for nx in x.saturating_sub(3)..(x + 4).min(w) {
                        near[ny * w + nx] = true;
                    }
                }
            }
        }
    }
    for (value, near) in alpha.iter_mut().zip(near) {
        if !near {
            *value = 0.0;
        }
    }
}

/// Fills the holes inside the person: a white shirt against a pale wall is the classic case, where
/// a model lets go of the middle. A hole joined to the outside is real (an arm akimbo is open to
/// the wall); a closed one that is small beside the person is the model's doing.
pub fn fill_holes(alpha: &mut [f32], w: usize, h: usize, labels: &mut Vec<u32>, stack: &mut Vec<usize>) -> f32 {
    let person = alpha.iter().filter(|&&value| value >= 0.5).count();
    if person == 0 {
        return 0.0;
    }
    labels.clear();
    labels.resize(w * h, 0);
    let limit = (person / 8).max(4);
    let mut filled = 0;
    for start in 0..w * h {
        if alpha[start] >= 0.5 || labels[start] != 0 {
            continue;
        }
        let mut cells = vec![start];
        let mut touches = false;
        labels[start] = 1;
        stack.push(start);
        while let Some(at) = stack.pop() {
            let (x, y) = (at % w, at / w);
            touches |= x == 0 || y == 0 || x + 1 == w || y + 1 == h;
            let mut visit = |next: usize| {
                if alpha[next] < 0.5 && labels[next] == 0 {
                    labels[next] = 1;
                    cells.push(next);
                    stack.push(next);
                }
            };
            if x > 0 { visit(at - 1); }
            if x + 1 < w { visit(at + 1); }
            if y > 0 { visit(at - w); }
            if y + 1 < h { visit(at + w); }
        }
        if !touches && cells.len() <= limit {
            for at in &cells {
                alpha[*at] = 1.0;
            }
            filled += cells.len();
        }
    }
    (person + filled) as f32 / (w * h) as f32
}

/// Models are trained on well-lit pictures and lose a dark shirt on a dark room. A dim picture is
/// lifted, by a gamma that depends on how dark it is, before the model sees it; a bright one is
/// left alone.
pub fn lift_dark(rgb: &mut [f32]) {
    if rgb.is_empty() {
        return;
    }
    let mean = rgb.iter().sum::<f32>() / rgb.len() as f32;
    if mean >= 0.36 {
        return;
    }
    let gamma = (0.42f32.ln() / mean.max(0.02).ln()).clamp(0.4, 1.0);
    let table: Vec<f32> = (0..=255).map(|i| (i as f32 / 255.0).powf(gamma)).collect();
    for value in rgb {
        *value = table[(value.clamp(0.0, 1.0) * 255.0 + 0.5) as usize];
    }
}

/// A person who fills the picture is cut off by its bottom edge, not by the end of their body.
/// Models tend to lose the lap and legs, which leaves a scooped hole; where a large outline
/// ends low in the picture, each column is carried down to the bottom edge.
pub fn reach_bottom(alpha: &mut [f32], w: usize, h: usize) {
    let (mut x0, mut y0, mut x1, mut y1) = (w, h, 0, 0);
    for y in 0..h {
        for x in 0..w {
            if alpha[y * w + x] >= 0.5 {
                x0 = x0.min(x);
                y0 = y0.min(y);
                x1 = x1.max(x + 1);
                y1 = y1.max(y + 1);
            }
        }
    }
    if x1 <= x0 || (y1 - y0) * 10 < h * 6 || (x1 - x0) * 100 < w * 35 || y1 >= h {
        return;
    }
    for x in x0..x1 {
        let Some(bottom) = (0..h).rev().find(|&y| alpha[y * w + x] >= 0.5) else { continue };
        if bottom * 2 >= h {
            for y in bottom + 1..h {
                alpha[y * w + x] = 1.0;
            }
        }
    }
}

/// A box average of radius `r`, with the window shrunk at the borders.
fn box_filter(src: &[f32], w: usize, h: usize, r: usize, tmp: &mut Vec<f32>, out: &mut Vec<f32>) {
    tmp.resize(w * h, 0.0);
    out.resize(w * h, 0.0);
    for y in 0..h {
        let row = &src[y * w..(y + 1) * w];
        let mut sum: f32 = row[..(r + 1).min(w)].iter().sum();
        for x in 0..w {
            let (lo, hi) = (x.saturating_sub(r), (x + r + 1).min(w));
            tmp[y * w + x] = sum / (hi - lo) as f32;
            if x + r + 1 < w {
                sum += row[x + r + 1];
            }
            if x >= r {
                sum -= row[x - r];
            }
        }
    }
    for x in 0..w {
        let mut sum = 0.0;
        for y in 0..(r + 1).min(h) {
            sum += tmp[y * w + x];
        }
        for y in 0..h {
            let (lo, hi) = (y.saturating_sub(r), (y + r + 1).min(h));
            out[y * w + x] = sum / (hi - lo) as f32;
            if y + r + 1 < h {
                sum += tmp[(y + r + 1) * w + x];
            }
            if y >= r {
                sum -= tmp[(y - r) * w + x];
            }
        }
    }
}

/// The coefficients of a guided filter (He and Sun's fast variant): the outline is, near its
/// edge, a straight-line function of the picture's brightness, so it can be asked about at
/// full size from a grid a sixteenth of the pixels.
#[derive(Default)]
pub struct Guided {
    pub a: Vec<f32>,
    pub b: Vec<f32>,
    tmp: Vec<f32>,
    guide: Vec<f32>,
    products: Vec<f32>,
    mean_i: Vec<f32>,
    mean_p: Vec<f32>,
    mean_ip: Vec<f32>,
    mean_ii: Vec<f32>,
}

impl Guided {
    pub fn fit(&mut self, alpha: &[f32], luma: &[u8], w: usize, h: usize, r: usize, eps: f32) {
        self.guide.clear();
        self.guide.extend(luma.iter().map(|&value| f32::from(value) / 255.0));
        let guide = std::mem::take(&mut self.guide);
        box_filter(&guide, w, h, r, &mut self.tmp, &mut self.mean_i);
        box_filter(alpha, w, h, r, &mut self.tmp, &mut self.mean_p);
        self.products.clear();
        self.products.extend(guide.iter().zip(alpha).map(|(i, p)| i * p));
        box_filter(&self.products, w, h, r, &mut self.tmp, &mut self.mean_ip);
        self.products.clear();
        self.products.extend(guide.iter().map(|i| i * i));
        box_filter(&self.products, w, h, r, &mut self.tmp, &mut self.mean_ii);
        self.guide = guide;
        self.products.clear();
        let mut a = std::mem::take(&mut self.a);
        let mut b = std::mem::take(&mut self.b);
        a.resize(w * h, 0.0);
        b.resize(w * h, 0.0);
        for i in 0..w * h {
            let variance = self.mean_ii[i] - self.mean_i[i] * self.mean_i[i];
            let covariance = self.mean_ip[i] - self.mean_i[i] * self.mean_p[i];
            a[i] = covariance / (variance + eps);
            b[i] = self.mean_p[i] - a[i] * self.mean_i[i];
        }
        box_filter(&a, w, h, r, &mut self.tmp, &mut self.products);
        a.copy_from_slice(&self.products);
        box_filter(&b, w, h, r, &mut self.tmp, &mut self.products);
        b.copy_from_slice(&self.products);
        self.products.clear();
        self.a = a;
        self.b = b;
    }
}

pub const BACKGROUND: u8 = 0;
pub const PERSON: u8 = 1;
pub const EDGE: u8 = 2;

/// Marks each cell as certainly person, certainly background, or near the edge, where the
/// guided filter has to be asked about every pixel.
pub fn classify(alpha: &[f32], w: usize, h: usize, out: &mut Vec<u8>) {
    out.clear();
    out.resize(w * h, EDGE);
    for y in 0..h {
        for x in 0..w {
            let (mut low, mut high) = (1.0f32, 0.0f32);
            for ny in y.saturating_sub(1)..(y + 2).min(h) {
                for nx in x.saturating_sub(1)..(x + 2).min(w) {
                    let value = alpha[ny * w + nx];
                    low = low.min(value);
                    high = high.max(value);
                }
            }
            out[y * w + x] = if low >= 0.97 { PERSON } else if high <= 0.03 { BACKGROUND } else { EDGE };
        }
    }
}

/// The outline at the full size of a picture, one byte for each pixel, from what was worked out on
/// the grid. `luma` is the brightness of the picture itself, which is what puts the edge in its place.
pub fn at_full_size(guided: &Guided, class: &[u8], (w, h): (usize, usize), luma: &[u8], (width, height): (usize, usize), out: &mut Vec<u8>) {
    out.clear();
    out.resize(width * height, 0);
    let place = |at: usize, full: usize, cells: usize| {
        let place = ((at as f32 + 0.5) * cells as f32 / full as f32 - 0.5).clamp(0.0, (cells - 1) as f32);
        (place as usize, (place as usize + 1).min(cells - 1), place.fract())
    };
    let columns: Vec<_> = (0..width).map(|x| place(x, width, w)).collect();
    for y in 0..height {
        let (y0, y1, ty) = place(y, height, h);
        let cells = &class[(y * h / height).min(h - 1) * w..][..w];
        for x in 0..width {
            let at = y * width + x;
            match cells[(x * w / width).min(w - 1)] {
                BACKGROUND => {}
                PERSON => out[at] = 255,
                _ => {
                    let (x0, x1, tx) = columns[x];
                    let between = |of: &[f32]| {
                        let top = of[y0 * w + x0] * (1.0 - tx) + of[y0 * w + x1] * tx;
                        let bottom = of[y1 * w + x0] * (1.0 - tx) + of[y1 * w + x1] * tx;
                        top * (1.0 - ty) + bottom * ty
                    };
                    let value = between(&guided.a) * f32::from(luma[at]) / 255.0 + between(&guided.b);
                    out[at] = (value.clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
                }
            }
        }
    }
}

/// The average colour of what is certainly background, which is what the edge pixels have
/// to be cleaned of. `None` when the person fills the picture.
pub fn background_colour(small: &Small, class: &[u8]) -> Option<[f32; 3]> {
    let (mut sum, mut count) = ([0.0f64; 3], 0u32);
    for (i, &kind) in class.iter().enumerate() {
        if kind == BACKGROUND {
            sum[0] += f64::from(small.y[i]);
            sum[1] += f64::from(small.u[i]);
            sum[2] += f64::from(small.v[i]);
            count += 1;
        }
    }
    (count >= (class.len() / 50).max(8) as u32).then(|| sum.map(|total| (total / f64::from(count)) as f32))
}

/// Alpha for key mode: how far each cell's colour is from the one to remove.
pub fn key_alpha(small: &Small, key: [u8; 3], tolerance: f64, out: &mut Vec<f32>) {
    // Distance in chroma, the way a keyer measures it, with a little of the brightness so
    // a shadow on the wall is still wall.
    let [kr, kg, kb] = key.map(f32::from);
    let ky = 0.299 * kr + 0.587 * kg + 0.114 * kb;
    let ku = 128.0 + (kb - ky) * 0.564;
    let kv = 128.0 + (kr - ky) * 0.713;
    let near = 8.0 + tolerance as f32 * 60.0;
    let far = near + 14.0;
    out.clear();
    out.extend((0..small.w * small.h).map(|i| {
        let du = f32::from(small.u[i]) - ku;
        let dv = f32::from(small.v[i]) - kv;
        let chroma = (du * du + dv * dv).sqrt();
        // A very dark or very bright pixel has no reliable colour.
        let weight = ((f32::from(small.y[i]) - 16.0) / 40.0).clamp(0.0, 1.0) * ((240.0 - f32::from(small.y[i])) / 40.0).clamp(0.0, 1.0);
        let distance = chroma * weight + (1.0 - weight) * far;
        smoothstep(near, far, distance)
    }));
}

#[cfg(test)]
mod settle_tests {
    use super::Settle;

    #[test]
    fn a_finished_outline_that_flips_on_a_still_picture_stays_put() {
        let (w, h) = (10, 6);
        let luma = vec![90u8; w * h];
        let mut settle = Settle::default();
        let mut seen = Vec::new();
        for step in 0..60 {
            // The cleaning steps cut at a threshold, so the answer jumps between 0 and 1.
            let mut alpha = vec![if step % 2 == 0 { 1.0f32 } else { 0.0 }; w * h];
            settle.apply(&mut alpha, &luma, w, h);
            if step >= 20 {
                seen.push(alpha[25]);
            }
        }
        let (low, high) = seen.iter().fold((1.0f32, 0.0f32), |(l, h), &v| (l.min(v), h.max(v)));
        assert!(high - low < 0.12, "{low} {high}");
    }

    #[test]
    fn a_small_wobble_is_ignored_and_a_lasting_change_still_gets_through() {
        let (w, h) = (8, 8);
        let luma = vec![120u8; w * h];
        let mut settle = Settle::default();
        let mut alpha = vec![0.5f32; w * h];
        settle.apply(&mut alpha, &luma, w, h);
        let mut wobble = vec![0.54f32; w * h];
        settle.apply(&mut wobble, &luma, w, h);
        assert_eq!(wobble[10], 0.5);
        let mut last = 0.0;
        for _ in 0..40 {
            let mut lasting = vec![1.0f32; w * h];
            settle.apply(&mut lasting, &luma, w, h);
            last = lasting[10];
        }
        assert!(last > 0.93, "{last}");
    }

    #[test]
    fn where_the_picture_moves_the_outline_follows_at_once() {
        let (w, h) = (8, 8);
        let mut settle = Settle::default();
        let mut alpha = vec![0.0f32; w * h];
        settle.apply(&mut alpha, &vec![40u8; w * h], w, h);
        let mut arrived = vec![1.0f32; w * h];
        settle.apply(&mut arrived, &vec![200u8; w * h], w, h);
        assert_eq!(arrived[20], 1.0);
    }

    #[test]
    fn the_edge_coefficients_hold_still_where_the_picture_does() {
        let (w, h) = (6, 6);
        let luma = vec![100u8; w * h];
        let mut settle = Settle::default();
        let mut alpha = vec![0.5f32; w * h];
        settle.apply(&mut alpha, &luma, w, h);
        settle.coefficients(&mut vec![1.0; w * h], &mut vec![0.0; w * h]);
        settle.apply(&mut alpha, &luma, w, h);
        let (mut a, mut b) = (vec![3.0f32; w * h], vec![-1.0f32; w * h]);
        settle.coefficients(&mut a, &mut b);
        assert!(a[7] < 1.5 && b[7] > -0.3, "{} {}", a[7], b[7]);
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_model_flickering_on_a_still_part_of_the_picture_does_not_flicker_the_outline() {
        let mut temporal = Temporal::default();
        let luma = vec![40u8; 50];
        let mut seen = Vec::new();
        for step in 0..40 {
            // The model flips its mind every time on a part where nothing moves.
            let mut raw = vec![if step % 2 == 0 { 0.9f32 } else { 0.1 }; 50];
            temporal.apply(&mut raw, &luma);
            if step >= 10 {
                seen.push(raw[0]);
            }
        }
        let (low, high) = seen.iter().fold((1.0f32, 0.0f32), |(l, h), &v| (l.min(v), h.max(v)));
        assert!(high - low < 0.2, "{low} {high}");
    }

    #[test]
    fn a_dark_picture_is_lifted_and_a_bright_one_is_not() {
        let mut dark = vec![0.08f32; 300];
        lift_dark(&mut dark);
        assert!(dark[0] > 0.2, "{}", dark[0]);
        let mut bright = vec![0.6f32; 300];
        lift_dark(&mut bright);
        assert_eq!(bright[0], 0.6);
    }

    #[test]
    fn a_big_outline_that_ends_low_is_carried_to_the_bottom_but_a_small_one_is_not() {
        let (w, h) = (20, 20);
        let mut big = vec![0.0f32; w * h];
        for y in 2..14 { for x in 4..16 { big[y * w + x] = 1.0; } }
        reach_bottom(&mut big, w, h);
        assert_eq!(big[19 * w + 8], 1.0);
        assert_eq!(big[19 * w + 1], 0.0, "outside the person's columns");
        let mut small = vec![0.0f32; w * h];
        for y in 8..13 { for x in 8..12 { small[y * w + x] = 1.0; } }
        reach_bottom(&mut small, w, h);
        assert_eq!(small[19 * w + 9], 0.0);
    }

    #[test]
    fn a_closed_hole_in_the_person_is_filled_but_a_gap_to_the_wall_is_not() {
        let (w, h) = (20, 20);
        let mut alpha = vec![0.0f32; w * h];
        for y in 2..18 { for x in 2..18 { alpha[y * w + x] = 1.0; } }
        for y in 8..10 { for x in 8..10 { alpha[y * w + x] = 0.0; } }
        for y in 2..6 { alpha[y * w + 10] = 0.0; }
        for y in 2..6 { alpha[y * w + 11] = 0.0; }
        for y in 0..2 { for x in 10..12 { alpha[y * w + x] = 0.0; } }
        let (mut labels, mut stack) = (Vec::new(), Vec::new());
        super::fill_holes(&mut alpha, w, h, &mut labels, &mut stack);
        assert_eq!(alpha[8 * w + 8], 1.0, "closed hole filled");
        assert_eq!(alpha[3 * w + 10], 0.0, "slit open to the wall kept");
    }

    use super::*;

    fn grey(width: usize, height: usize, level: u8) -> Frame {
        let mut data = vec![level; width * height];
        data.extend(std::iter::repeat(128).take(width * height / 2));
        Frame { width, height, data, time: 0, bt709: true, full_range: false }
    }

    #[test]
    fn the_grid_is_a_quarter_of_the_picture_and_never_wide() {
        assert_eq!(grid_for(1920, 1080), (480, 270));
        assert_eq!(grid_for(640, 480), (160, 120));
        assert_eq!(grid_for(7680, 4320), (480, 270));
        assert!(grid_for(32, 32).0 >= 16);
    }

    #[test]
    fn a_grey_picture_gives_equal_red_green_and_blue() {
        let frame = grey(64, 36, 126);
        let mut rgb = Vec::new();
        sample_rgb(&frame, Region::WHOLE, (16, 9), &mut rgb);
        let plane = 16 * 9;
        for i in 0..plane {
            assert!((rgb[i] - rgb[plane + i]).abs() < 0.01 && (rgb[i] - rgb[2 * plane + i]).abs() < 0.01);
            assert!((rgb[i] - 0.5).abs() < 0.02, "{}", rgb[i]);
        }
        let mut small = Small::default();
        sample_yuv(&frame, (16, 9), &mut small);
        assert!(small.y.iter().all(|&y| y == 126) && small.u.iter().all(|&u| u == 128));
    }

    #[test]
    fn a_region_samples_only_that_part() {
        let mut frame = grey(64, 36, 30);
        for y in 0..36 {
            for x in 32..64 {
                frame.data[y * 64 + x] = 200;
            }
        }
        let mut right = Vec::new();
        sample_rgb(&frame, Region { x0: 0.5, y0: 0.0, x1: 1.0, y1: 1.0 }, (8, 8), &mut right);
        assert!(right[..64].iter().all(|&red| red > 0.7));
    }

    #[test]
    fn a_still_picture_keeps_its_outline_and_a_moving_one_follows() {
        let mut temporal = Temporal::default();
        let luma = vec![100u8; 100];
        let mut first = vec![1.0; 100];
        temporal.apply(&mut first, &luma);
        // The model wobbles on a picture that has not changed.
        let mut wobble = vec![0.8; 100];
        temporal.apply(&mut wobble, &luma);
        assert!(wobble.iter().all(|&value| value > 0.97), "{}", wobble[0]);
        // The picture changed a lot there, and the model says the person left.
        let mut gone = vec![0.0; 100];
        temporal.apply(&mut gone, &vec![20u8; 100]);
        assert!(gone.iter().all(|&value| value < 0.25), "{}", gone[0]);
    }

    #[test]
    fn shaping_snaps_the_ends_and_moves_the_edge() {
        let mut flat = vec![0.01, 0.5, 0.99];
        shape(&mut flat, 0.0, 0.0);
        // The default leans towards keeping the person: a half-sure cell stays.
        assert_eq!(flat, vec![0.0, 1.0, 1.0]);
        let mut unsure = vec![0.3];
        shape(&mut unsure, 0.0, 0.0);
        assert_eq!(unsure, vec![0.0]);
        let (mut grown, mut shrunk) = (vec![0.45; 4], vec![0.45; 4]);
        shape(&mut grown, 1.0, 0.2);
        shape(&mut shrunk, -1.0, 0.2);
        assert!(grown[0] > 0.9 && shrunk[0] < 0.1);
    }

    #[test]
    fn a_stray_blob_goes_and_the_person_stays() {
        let (w, h) = (40, 30);
        let mut alpha = vec![0.0; w * h];
        for y in 5..28 {
            for x in 10..25 {
                alpha[y * w + x] = 1.0;
            }
        }
        // A blob on the other side of the picture, and a one-cell speck.
        for y in 2..4 {
            for x in 33..35 {
                alpha[y * w + x] = 1.0;
            }
        }
        alpha[20 * w + 36] = 1.0;
        keep_main(&mut alpha, w, h, &mut Vec::new(), &mut Vec::new());
        assert_eq!(alpha[15 * w + 15], 1.0);
        assert_eq!(alpha[3 * w + 33], 0.0);
        assert_eq!(alpha[20 * w + 36], 0.0);
    }

    #[test]
    fn the_guided_filter_narrows_a_blurry_edge_onto_the_one_in_the_picture() {
        // The picture has a hard edge at column 20; the model's outline is a soft ramp around it.
        let (w, h) = (40, 20);
        let luma: Vec<u8> = (0..w * h).map(|i| if i % w < 20 { 40 } else { 200 }).collect();
        let soft: Vec<f32> = (0..w * h).map(|i| ((i % w) as f32 - 17.0).clamp(0.0, 6.0) / 6.0).collect();
        let mut guided = Guided::default();
        guided.fit(&soft, &luma, w, h, 2, 1e-3);
        let at = |x: usize| (guided.a[10 * w + x] * f32::from(luma[10 * w + x]) / 255.0 + guided.b[10 * w + x]).clamp(0.0, 1.0);
        let transition = |value: &dyn Fn(usize) -> f32| (0..w).filter(|&x| (0.2..0.8).contains(&value(x))).count();
        let (before, after) = (transition(&|x| soft[10 * w + x]), transition(&at));
        assert!(after < before, "{after} columns are still half way, there were {before}");
        // And it is on the right side of the edge.
        assert!(at(16) < 0.2 && at(24) > 0.8, "{} {}", at(16), at(24));
    }

    #[test]
    fn cells_are_classified_by_their_neighbours() {
        let (w, h) = (12, 6);
        let alpha: Vec<f32> = (0..w * h).map(|i| if i % w < 6 { 1.0 } else { 0.0 }).collect();
        let mut class = Vec::new();
        classify(&alpha, w, h, &mut class);
        assert_eq!(class[2 * w + 1], PERSON);
        assert_eq!(class[2 * w + 10], BACKGROUND);
        assert_eq!(class[2 * w + 5], EDGE);
        assert_eq!(class[2 * w + 6], EDGE);
    }

    #[test]
    fn a_plain_wall_keys_out_and_a_face_does_not() {
        let mut small = Small { w: 2, h: 1, y: vec![120, 90], u: vec![60, 110], v: vec![110, 150], };
        // The key is the wall's colour.
        let (key_y, key_u, key_v) = (120.0f32, 60.0f32, 110.0f32);
        let r = key_y + 1.403 * (key_v - 128.0);
        let b = key_y + 1.773 * (key_u - 128.0);
        let g = (key_y - 0.299 * r - 0.114 * b) / 0.587;
        let mut out = Vec::new();
        key_alpha(&small, [r as u8, g as u8, b as u8], 0.35, &mut out);
        assert!(out[0] < 0.1 && out[1] > 0.9, "{out:?}");
        small.y[1] = 0;
        key_alpha(&small, [r as u8, g as u8, b as u8], 0.35, &mut out);
        assert!(out[1] > 0.9, "black is not wall-coloured");
    }

    #[test]
    fn the_background_colour_is_what_is_certainly_background() {
        let mut small = Small { w: 10, h: 10, y: vec![200; 100], u: vec![90; 100], v: vec![140; 100] };
        let mut class = vec![BACKGROUND; 100];
        assert_eq!(background_colour(&small, &class), Some([200.0, 90.0, 140.0]));
        class.fill(PERSON);
        assert_eq!(background_colour(&small, &class), None);
        class[..40].fill(BACKGROUND);
        small.y[0] = 100;
        assert!(background_colour(&small, &class).is_some());
    }
}
