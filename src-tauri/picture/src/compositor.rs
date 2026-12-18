//! Draws a scene into one NV12 frame on the CPU. Encoders take NV12 directly, so
//! nothing is read back from a graphics card and tests compare exact pixels.
pub use super::painters::Painters;
use super::scene::{Look, Rect, Tile};
use std::borrow::Cow;

/// One captured picture: tightly packed NV12 with even dimensions.
pub struct Frame {
    pub width: usize,
    pub height: usize,
    pub data: Vec<u8>,
    pub time: i64,
    pub bt709: bool,
    pub full_range: bool,
}

/// Borrowed pixels, from a captured frame or one this module drew.
#[derive(Clone, Copy)]
pub struct Picture<'a> {
    pub width: usize,
    pub height: usize,
    pub data: &'a [u8],
    pub bt709: bool,
    pub full_range: bool,
}

impl Frame {
    pub fn view(&self) -> Picture<'_> {
        let Self { width, height, bt709, full_range, .. } = *self;
        Picture { width, height, data: &self.data, bt709, full_range }
    }
}

pub struct Layer<'a> {
    pub frame: Picture<'a>,
    pub tile: &'a Tile,
    pub look: Look,
}

/// Fixed-point colour transform from source YUV to BT.709 limited range.
type Colour = [[i32; 4]; 3];
const POINT: i32 = 12;
/// The studio's frame colour, #100f0d.
const BACKGROUND: [u8; 3] = [29, 127, 128];

type Affine = [[f64; 4]; 3];

fn chain(second: &Affine, first: &Affine) -> Affine {
    let mut out = [[0.0; 4]; 3];
    for (row, line) in out.iter_mut().enumerate() {
        for (column, cell) in line.iter_mut().enumerate() {
            *cell = (0..3).map(|k| second[row][k] * first[k][column]).sum::<f64>();
        }
        line[3] += second[row][3];
    }
    out
}

fn to_rgb(bt709: bool, full: bool) -> Affine {
    let (kr, kb) = if bt709 { (0.2126, 0.0722) } else { (0.299, 0.114) };
    let kg = 1.0 - kr - kb;
    let (offset, luma, chroma) = if full {
        (0.0, 1.0 / 255.0, 1.0 / 255.0)
    } else {
        (16.0, 1.0 / 219.0, 1.0 / 224.0)
    };
    let (red, blue) = (2.0 * (1.0 - kr) * chroma, 2.0 * (1.0 - kb) * chroma);
    let (green_u, green_v) = (-blue * kb / kg, -red * kr / kg);
    let base = -offset * luma;
    [
        [luma, 0.0, red, base - 128.0 * red],
        [luma, green_u, green_v, base - 128.0 * (green_u + green_v)],
        [luma, blue, 0.0, base - 128.0 * blue],
    ]
}

const LUMA: [f64; 3] = [0.2126, 0.7152, 0.0722];

fn from_rgb() -> Affine {
    let [r, g, b] = LUMA;
    let (u, v) = (224.0 / (2.0 * (1.0 - b)), 224.0 / (2.0 * (1.0 - r)));
    [
        [219.0 * r, 219.0 * g, 219.0 * b, 16.0],
        [-u * r, -u * g, u * (1.0 - b), 128.0],
        [v * (1.0 - r), -v * g, -v * b, 128.0],
    ]
}

fn colour(frame: &Picture, look: Look) -> Colour {
    let gain = 2f64.powf(look.exposure / 2.2);
    let contrast = 1.0 + look.contrast / 100.0;
    let (warmth, tint) = (look.warmth / 250.0, look.tint / 250.0);
    let offset = look.brightness / 200.0 + 0.5 - 0.5 * contrast;
    let channel = |balance: f64| gain * balance * contrast;
    let tone = [
        [channel(1.0 + warmth), 0.0, 0.0, offset],
        [0.0, channel(1.0 - tint), 0.0, offset],
        [0.0, 0.0, channel(1.0 - warmth), offset],
    ];
    let vivid = 1.0 + look.saturation / 50.0;
    let mut saturation = [[0.0; 4]; 3];
    for (row, line) in saturation.iter_mut().enumerate() {
        for column in 0..3 {
            line[column] = LUMA[column] * (1.0 - vivid) + if row == column { vivid } else { 0.0 };
        }
    }
    let source = to_rgb(frame.bt709, frame.full_range);
    let total = chain(&from_rgb(), &chain(&saturation, &chain(&tone, &source)));
    total.map(|line| line.map(|value| (value * f64::from(1 << POINT)).round() as i32))
}

/// Corrections that depend on how bright a pixel is. Left out when nothing asks for them.
struct Curves {
    luma: [i32; 256],
    chroma: [[i32; 2]; 256],
}

impl Curves {
    fn new(look: Look) -> Option<Box<Self>> {
        let Look { shadows, highlights, balance, .. } = look;
        if shadows == 0.0 && highlights == 0.0 && balance == [[0.0; 2]; 3] {
            return None;
        }
        let mut curves = Box::new(Self { luma: [0; 256], chroma: [[0; 2]; 256] });
        for value in 0..256 {
            let t = ((value as f64 - 16.0) / 219.0).clamp(0.0, 1.0);
            // Both humps end at zero, and are low enough that brighter always stays brighter.
            let (dark, bright) = (6.75 * t * (1.0 - t) * (1.0 - t), 6.75 * t * t * (1.0 - t));
            let level = t + 0.13 * (shadows * dark + highlights * bright) / 50.0;
            curves.luma[value] = (16.0 + 219.0 * level).round() as i32;
            let weights = [(1.0 - t) * (1.0 - t), 2.0 * t * (1.0 - t), t * t];
            for (axis, cell) in curves.chroma[value].iter_mut().enumerate() {
                let shift: f64 = weights.iter().zip(&balance).map(|(weight, point)| weight * point[axis]).sum();
                *cell = (48.0 * shift).round() as i32;
            }
        }
        Some(curves)
    }
}

/// The correction that makes the neutral parts of a picture grey and its brightness ordinary.
pub fn neutralize(frame: &Picture, look: Look) -> Option<Look> {
    let matrix = to_rgb(frame.bt709, frame.full_range);
    let (luma, chroma) = frame.data.split_at(frame.width * frame.height);
    // Strong colours say little about the light, so they only count when there is nothing else.
    let (mut grey, mut all) = ([0.0; 4], [0.0; 4]);
    for row in (0..frame.height / 2).step_by(4) {
        for column in (0..frame.width / 2).step_by(4) {
            let y = f64::from(luma[row * 2 * frame.width + column * 2]);
            let uv = &chroma[row * frame.width + column * 2..][..2];
            let (u, v) = (f64::from(uv[0]), f64::from(uv[1]));
            let rgb = matrix.map(|line| line[0] * y + line[1] * u + line[2] * v + line[3]);
            let (low, high) = (rgb[0].min(rgb[1]).min(rgb[2]), rgb[0].max(rgb[1]).max(rgb[2]));
            if low < 0.03 || high > 0.97 {
                continue;
            }
            for sum in [Some(&mut all), (high - low < 0.3 * high + 0.05).then_some(&mut grey)].into_iter().flatten() {
                for (cell, value) in sum.iter_mut().zip([rgb[0], rgb[1], rgb[2], 1.0]) {
                    *cell += value;
                }
            }
        }
    }
    let [r, g, b, count] = if grey[3] * 10.0 > all[3] { grey } else { all };
    if count < 20.0 {
        return None;
    }
    let warmth = (b - r) / (b + r);
    let tint = 1.0 - r * (1.0 + warmth) / g;
    let bright = (LUMA[0] * all[0] + LUMA[1] * all[1] + LUMA[2] * all[2]) / all[3];
    let exposure = 2.2 * (0.42 / bright).log2() * 0.7;
    let near = |value: f64| (value * 250.0).round().clamp(-50.0, 50.0);
    Some(Look { warmth: near(warmth), tint: near(tint), exposure: (exposure.clamp(-1.2, 1.2) * 10.0).round() / 10.0, ..look })
}

/// A tile resolved to even output pixels and the part of the source it shows.
struct Placed<'a> {
    frame: Cow<'a, [u8]>,
    width: usize,
    height: usize,
    x: usize,
    y: usize,
    w: usize,
    h: usize,
    luma: Vec<(u32, i32)>,
    chroma: Vec<(u32, i32)>,
    luma_rows: Span,
    chroma_rows: Span,
    /// Source columns map one to one to output columns.
    copies: bool,
    top: f64,
    step: f64,
    colour: Colour,
    curves: Option<Box<Curves>>,
    mask: Option<Mask>,
}

#[derive(Clone, Copy)]
struct Mask {
    circle: bool,
    border: f32,
}

impl Mask {
    /// Coverage and border strength for a point in a tile, 0 to 256.
    fn at(self, x: f32, y: f32, w: f32, h: f32) -> (i32, i32) {
        let outside = if self.circle {
            let (rx, ry) = (w / 2.0, h / 2.0);
            let (dx, dy) = ((x - rx) / rx, (y - ry) / ry);
            ((dx * dx + dy * dy).sqrt() - 1.0) * rx.min(ry)
        } else {
            -x.min(y).min(w - x).min(h - y)
        };
        let fixed = |value: f32| (value.clamp(0.0, 1.0) * 256.0) as i32;
        let cover = if self.circle { fixed(0.5 - outside) } else { 256 };
        let edge = if self.border > 0.0 { fixed(outside + self.border + 0.5) } else { 0 };
        (cover, edge)
    }
}

fn even(value: f64) -> usize {
    (value / 2.0).round() as usize * 2
}

/// The source rectangle a tile shows and where it lands, in pixels.
fn geometry(tile: &Tile, (width, height): (f64, f64), out: (usize, usize)) -> (Rect, [usize; 4]) {
    let (sw, sh) = (tile.crop.w * width, tile.crop.h * height);
    let left = even(tile.rect.x * out.0 as f64).min(out.0 - 2);
    let top = even(tile.rect.y * out.1 as f64).min(out.1 - 2);
    let right = even((tile.rect.x + tile.rect.w) * out.0 as f64).clamp(left + 2, out.0);
    let bottom = even((tile.rect.y + tile.rect.h) * out.1 as f64).clamp(top + 2, out.1);
    let (mut x, mut y, mut w, mut h) = (left, top, right - left, bottom - top);
    let aspect = w as f64 / h as f64;
    let (mut cw, mut ch) = (sw, sh);
    if tile.fit {
        // Fit keeps the whole source and leaves the rest of the tile empty.
        if sw / sh > aspect {
            let fitted = even(w as f64 * sh / sw).clamp(2, h);
            y += (h - fitted) / 4 * 2;
            h = fitted;
        } else {
            let fitted = even(h as f64 * sw / sh).clamp(2, w);
            x += (w - fitted) / 4 * 2;
            w = fitted;
        }
    } else if sw / sh > aspect {
        cw = sh * aspect;
    } else {
        ch = sw / aspect;
    }
    cw /= tile.zoom;
    ch /= tile.zoom;
    let (x0, y0) = (tile.crop.x * width, tile.crop.y * height);
    let crop = Rect { x: x0 + (sw - cw) * tile.pan_x, y: y0 + (sh - ch) * tile.pan_y, w: cw, h: ch };
    (crop, [x, y, w, h])
}

/// Half-size copy, averaging each 2 × 2 block, so strong reductions do not shimmer.
fn halve(data: &[u8], width: usize, height: usize) -> (Vec<u8>, usize, usize) {
    let (w, h) = (width / 4 * 2, height / 4 * 2);
    let mut out = vec![0; frame_bytes(w, h)];
    let (luma, chroma) = out.split_at_mut(w * h);
    let average = |sum: u16| ((sum + 2) / 4) as u8;
    for (row, line) in luma.chunks_exact_mut(w).enumerate() {
        let a = &data[row * 2 * width..][..w * 2];
        let b = &data[(row * 2 + 1) * width..][..w * 2];
        for ((cell, a), b) in line.iter_mut().zip(a.chunks_exact(2)).zip(b.chunks_exact(2)) {
            *cell = average(u16::from(a[0]) + u16::from(a[1]) + u16::from(b[0]) + u16::from(b[1]));
        }
    }
    let uv = &data[width * height..];
    for (row, line) in chroma.chunks_exact_mut(w).enumerate() {
        let a = &uv[row * 2 * width..][..w * 2];
        let b = &uv[(row * 2 + 1) * width..][..w * 2];
        for ((cell, a), b) in line.chunks_exact_mut(2).zip(a.chunks_exact(4)).zip(b.chunks_exact(4)) {
            for i in 0..2 {
                cell[i] = average(u16::from(a[i]) + u16::from(a[i + 2]) + u16::from(b[i]) + u16::from(b[i + 2]));
            }
        }
    }
    (out, w, h)
}

/// The first and last sample that may be read.
type Span = (f64, f64);

/// Keeps blending at the edges of a crop from picking up what lies outside it.
fn span(start: f64, length: f64, limit: usize) -> Span {
    let last = ((start + length + 1e-6).floor() - 1.0).clamp(0.0, (limit - 1) as f64);
    ((start - 1e-6).ceil().clamp(0.0, last), last)
}

/// The first of two neighbouring samples and the weight of the second, 0 to 256.
fn split(position: f64, limit: usize, (low, high): Span) -> (u32, i32) {
    let position = position.max(low).min(high);
    let first = (position as usize).min(limit.saturating_sub(2));
    (first as u32, ((position - first as f64) * 256.0).round() as i32)
}

fn columns(count: usize, start: f64, step: f64, limit: usize, allowed: Span, mirror: bool) -> Vec<(u32, i32)> {
    let at = |i: usize| split(start + (i as f64 + 0.5) * step - 0.5, limit, allowed);
    let mut map: Vec<_> = (0..count).map(at).collect();
    if mirror {
        map.reverse();
    }
    map
}

impl<'a> Placed<'a> {
    fn new(layer: &Layer<'a>, out: (usize, usize)) -> Self {
        let source = layer.frame;
        let (mut width, mut height) = (source.width, source.height);
        let (mut crop, [x, y, w, h]) = geometry(layer.tile, (width as f64, height as f64), out);
        let mut frame = Cow::Borrowed(source.data);
        let allowed = layer.tile.crop;
        while crop.h / h as f64 >= 2.0 && width >= 8 && height >= 8
            && (allowed == Rect::WHOLE || (width % 4 == 0 && height % 4 == 0))
        {
            let (smaller, sw, sh) = halve(&frame, width, height);
            let (rx, ry) = (sw as f64 / width as f64, sh as f64 / height as f64);
            crop = Rect { x: crop.x * rx, y: crop.y * ry, w: crop.w * rx, h: crop.h * ry };
            (frame, width, height) = (smaller.into(), sw, sh);
        }
        let step = crop.w / w as f64;
        let Tile { circle, border, mirror, .. } = *layer.tile;
        let rim = if border { (out.0.min(out.1) as f32 / 135.0).max(1.0) } else { 0.0 };
        let across = |size: usize| span(allowed.x * size as f64, allowed.w * size as f64, size);
        let down = |size: usize| span(allowed.y * size as f64, allowed.h * size as f64, size);
        Self {
            luma: columns(w, crop.x, step, width, across(width), mirror),
            chroma: columns(w / 2, crop.x / 2.0, step, width / 2, across(width / 2), mirror),
            luma_rows: down(height),
            chroma_rows: down(height / 2),
            copies: (step - 1.0).abs() < 1e-9 && !mirror,
            top: crop.y,
            step: crop.h / h as f64,
            colour: colour(&source, layer.look),
            curves: Curves::new(layer.look),
            mask: (circle || border).then_some(Mask { circle, border: rim }),
            frame,
            width,
            height,
            x,
            y,
            w,
            h,
        }
    }

    /// Blends two source rows into `line`, then samples `map` from it.
    #[inline(always)]
    fn sample<const N: usize>(
        &self,
        plane: &[u8],
        (rows, allowed): (usize, Span),
        at: f64,
        map: &[(u32, i32)],
        line: &mut Vec<u16>,
        out: &mut [i32],
    ) {
        let (first, weight) = split(at, rows, allowed);
        let a = &plane[first as usize * self.width..][..self.width];
        let b = &plane[(first as usize + 1).min(rows - 1) * self.width..][..self.width];
        line.resize(self.width, 0);
        let (near, far) = (256 - weight as u16, weight as u16);
        for ((cell, &a), &b) in line.iter_mut().zip(a).zip(b) {
            *cell = u16::from(a) * near + u16::from(b) * far;
        }
        if self.copies && map[0].1 == 0 {
            // Same size as the output: nothing to blend sideways.
            let start = map[0].0 as usize * N;
            for (cell, &value) in out.iter_mut().zip(&line[start..]) {
                *cell = (i32::from(value) + 128) >> 8;
            }
            return;
        }
        for (cell, &(index, weight)) in out.chunks_exact_mut(N).zip(map) {
            let near = &line[index as usize * N..][..N * 2];
            for channel in 0..N {
                let (a, b) = (i32::from(near[channel]), i32::from(near[channel + N]));
                cell[channel] = (a * (256 - weight) + b * weight + 32_768) >> 16;
            }
        }
    }

    fn draw(&self, row: usize, luma: [&mut [u8]; 2], chroma: &mut [u8], scratch: &mut Scratch) {
        #[cfg(target_arch = "x86_64")]
        {
            #[target_feature(enable = "avx2")]
            unsafe fn fast(tile: &Placed, row: usize, luma: [&mut [u8]; 2], chroma: &mut [u8], scratch: &mut Scratch) {
                tile.rows(row, luma, chroma, scratch);
            }
            if is_x86_feature_detected!("avx2") {
                // SAFETY: this processor supports AVX2, and the body is ordinary safe code.
                return unsafe { fast(self, row, luma, chroma, scratch) };
            }
        }
        self.rows(row, luma, chroma, scratch);
    }

    /// Draws the two output rows starting at `row`, which is relative to the tile.
    #[inline(always)]
    fn rows(&self, row: usize, luma: [&mut [u8]; 2], chroma: &mut [u8], scratch: &mut Scratch) {
        let Scratch { line, y, uv, cross, shades } = scratch;
        let (y_plane, uv_plane) = self.frame.split_at(self.width * self.height);
        let middle = self.top / 2.0 + (row as f64 / 2.0 + 0.5) * self.step - 0.5;
        for list in [&mut *y, &mut *uv, &mut *cross, &mut *shades] {
            list.resize(self.w, 0);
        }
        self.sample::<2>(uv_plane, (self.height / 2, self.chroma_rows), middle, &self.chroma, line, uv);
        let [to_y, to_u, to_v] = self.colour;
        let round = 1 << (POINT - 1);
        // What the colour of each pair adds to the brightness of its two pixels.
        for (cell, uv) in cross.chunks_exact_mut(2).zip(uv.chunks_exact(2)) {
            let value = to_y[1] * uv[0] + to_y[2] * uv[1] + to_y[3] + round;
            (cell[0], cell[1]) = (value, value);
        }
        let (w, h) = (self.w as f32, self.h as f32);
        for (offset, target) in luma.into_iter().enumerate() {
            let at = self.top + ((row + offset) as f64 + 0.5) * self.step - 0.5;
            self.sample::<1>(y_plane, (self.height, self.luma_rows), at, &self.luma, line, y);
            let target = &mut target[self.x..self.x + self.w];
            for ((cell, &y), &cross) in shades.iter_mut().zip(&*y).zip(&*cross) {
                *cell = ((to_y[0] * y + cross) >> POINT).clamp(16, 235);
            }
            if let Some(curves) = &self.curves {
                for cell in shades.iter_mut() {
                    *cell = curves.luma[(*cell & 255) as usize];
                }
            }
            match self.mask {
                None => {
                    for (cell, &value) in target.iter_mut().zip(&*shades) {
                        *cell = value as u8;
                    }
                }
                Some(mask) => {
                    for (column, (cell, &value)) in target.iter_mut().zip(&*shades).enumerate() {
                        let (cover, edge) = mask.at(column as f32 + 0.5, (row + offset) as f32 + 0.5, w, h);
                        let value = (value * (256 - edge) + 235 * edge) >> 8;
                        *cell = ((i32::from(*cell) * (256 - cover) + value * cover) >> 8) as u8;
                    }
                }
            }
        }
        let target = chroma[self.x..self.x + self.w].chunks_exact_mut(2);
        let values = y.chunks_exact(2).zip(uv.chunks_exact(2));
        for (pair, (cell, (y, uv))) in target.zip(values).enumerate() {
            let y = (y[0] + y[1]) >> 1;
            let shade = |line: [i32; 4]| {
                ((line[0] * y + line[1] * uv[0] + line[2] * uv[1] + line[3] + round) >> POINT).clamp(16, 240)
            };
            let (mut u, mut v) = (shade(to_u), shade(to_v));
            if let Some(curves) = &self.curves {
                let [du, dv] = curves.chroma[(shades[pair * 2] & 255) as usize];
                (u, v) = ((u + du).clamp(16, 240), (v + dv).clamp(16, 240));
            }
            match self.mask {
                None => (cell[0], cell[1]) = (u as u8, v as u8),
                Some(mask) => {
                    let (cover, edge) = mask.at(pair as f32 * 2.0 + 1.0, row as f32 + 1.0, w, h);
                    for (cell, value) in cell.iter_mut().zip([u, v]) {
                        let value = (value * (256 - edge) + 128 * edge) >> 8;
                        *cell = ((i32::from(*cell) * (256 - cover) + value * cover) >> 8) as u8;
                    }
                }
            }
        }
    }
}

#[derive(Default)]
struct Scratch {
    line: Vec<u16>,
    y: Vec<i32>,
    uv: Vec<i32>,
    cross: Vec<i32>,
    shades: Vec<i32>,
}

pub fn frame_bytes(width: usize, height: usize) -> usize {
    width * height * 3 / 2
}

/// Draws every layer, back to front, into an NV12 frame of `width` × `height`.
pub fn compose(out: &mut [u8], width: usize, height: usize, layers: &[Layer], painters: &Painters) {
    // A full-resolution SDR display with no corrections is already encoder-ready.
    // Preserve its exact pixels and avoid resampling text and UI edges.
    if let [layer] = layers {
        let tile = layer.tile;
        let frame = layer.frame;
        if frame.width == width && frame.height == height && frame.bt709 && !frame.full_range
            && tile.rect == Rect::WHOLE && tile.crop == Rect::WHOLE && tile.zoom == 1.0
            && !tile.mirror && !tile.circle && !tile.border && layer.look == Look::default()
        {
            out.copy_from_slice(&frame.data[..out.len()]);
            return;
        }
    }
    let placed: Vec<_> = layers.iter().map(|layer| Placed::new(layer, (width, height))).collect();
    let covered = placed.first().is_some_and(|layer| layer.x == 0 && layer.y == 0
        && layer.w == width && layer.h == height && layer.mask.is_none());
    let (luma, chroma) = out.split_at_mut(width * height);
    let rows = (height / 2).div_ceil(painters.hands());
    let placed = &placed;
    let bands = luma.chunks_mut(rows * 2 * width).zip(chroma.chunks_mut(rows * width));
    let work: Vec<Box<dyn FnOnce() + Send>> = bands
        .enumerate()
        .map(|(band, (luma, chroma))| {
            Box::new(move || {
                let mut scratch = Scratch::default();
                let pairs = luma.chunks_exact_mut(width * 2).zip(chroma.chunks_exact_mut(width));
                for (pair, (luma, chroma)) in pairs.enumerate() {
                    let y = (band * rows + pair) * 2;
                    if !covered {
                        luma.fill(BACKGROUND[0]);
                        for cell in chroma.chunks_exact_mut(2) {
                            cell.copy_from_slice(&BACKGROUND[1..]);
                        }
                    }
                    for layer in placed.iter().filter(|layer| y >= layer.y && y < layer.y + layer.h) {
                        let (first, second) = luma.split_at_mut(width);
                        layer.draw(y - layer.y, [first, second], chroma, &mut scratch);
                    }
                }
            }) as Box<dyn FnOnce() + Send>
        })
        .collect();
    painters.scatter(work);
}

/// Two rows of BGRA turned into NV12. Pulled out of `from_bgra` so the whole of it can be
/// compiled a second time with AVX2, the way `Placed::draw` does for the compositor. The
/// conversion had been left on the baseline instruction set while the compositor was not.
#[inline(always)]
fn convert_pair(upper: &[u8], lower: &[u8], luma: &mut [u8], chroma: &mut [u8], width: usize) {
    let (first, second) = luma.split_at_mut(width);
    for (source, target) in [(upper, first), (lower, second)] {
        for (cell, p) in target.iter_mut().zip(source.chunks_exact(4)) {
            let (b, g, r) = (i32::from(p[0]), i32::from(p[1]), i32::from(p[2]));
            *cell = ((r * 748 + g * 2516 + b * 254 + 67_584) >> 12) as u8;
        }
    }
    let blocks = upper.chunks_exact(8).zip(lower.chunks_exact(8));
    for (cell, (a, b)) in chroma.chunks_exact_mut(2).zip(blocks) {
        let sum = |i: usize| i32::from(a[i]) + i32::from(a[i + 4]) + i32::from(b[i]) + i32::from(b[i + 4]);
        let (blue, green, red) = (sum(0), sum(1), sum(2));
        cell[0] = ((-412 * red - 1387 * green + 1799 * blue + 2_105_344) >> 14) as u8;
        cell[1] = ((1799 * red - 1634 * green - 165 * blue + 2_105_344) >> 14) as u8;
    }
}

/// The same work, on whichever instruction set this processor turns out to have.
fn convert_pair_fastest(upper: &[u8], lower: &[u8], luma: &mut [u8], chroma: &mut [u8], width: usize) {
    #[cfg(target_arch = "x86_64")]
    {
        #[target_feature(enable = "avx2")]
        unsafe fn fast(upper: &[u8], lower: &[u8], luma: &mut [u8], chroma: &mut [u8], width: usize) {
            convert_pair(upper, lower, luma, chroma, width);
        }
        if is_x86_feature_detected!("avx2") {
            // SAFETY: this processor supports AVX2, and the body is ordinary safe code.
            return unsafe { fast(upper, lower, luma, chroma, width) };
        }
    }
    convert_pair(upper, lower, luma, chroma, width);
}

/// BGRA screen pixels to BT.709 NV12. `stride` is in bytes. `plain` keeps to the baseline
/// instruction set, so the benchmark can measure the two against each other in one process.
pub fn from_bgra(bgra: &[u8], stride: usize, width: usize, height: usize, out: &mut Vec<u8>, painters: &Painters) {
    convert(bgra, stride, (width, height), out, painters, false);
}

#[cfg(test)]
pub(crate) fn from_bgra_plain(bgra: &[u8], stride: usize, width: usize, height: usize, out: &mut Vec<u8>, painters: &Painters) {
    convert(bgra, stride, (width, height), out, painters, true);
}

fn convert(bgra: &[u8], stride: usize, (width, height): (usize, usize), out: &mut Vec<u8>, painters: &Painters, plain: bool) {
    out.resize(frame_bytes(width, height), 0);
    let (luma, chroma) = out.split_at_mut(width * height);
    let rows = (height / 2).div_ceil(painters.hands());
    let bands = luma.chunks_mut(rows * 2 * width).zip(chroma.chunks_mut(rows * width));
    let work: Vec<Box<dyn FnOnce() + Send>> = bands
        .enumerate()
        .map(|(band, (luma, chroma))| {
            Box::new(move || {
                let pairs = luma.chunks_exact_mut(width * 2).zip(chroma.chunks_exact_mut(width));
                for (pair, (luma, chroma)) in pairs.enumerate() {
                    let y = (band * rows + pair) * 2;
                    let upper = &bgra[y * stride..][..width * 4];
                    let lower = &bgra[(y + 1) * stride..][..width * 4];
                    if plain {
                        convert_pair(upper, lower, luma, chroma, width);
                    } else {
                        convert_pair_fastest(upper, lower, luma, chroma, width);
                    }
                }
            }) as Box<dyn FnOnce() + Send>
        })
        .collect();
    painters.scatter(work);
}

/// BT.709 NV12 to packed RGB, for the preview only.
pub fn to_rgb_pixels(nv12: &[u8], width: usize, height: usize) -> Vec<u8> {
    let mut rgb = Vec::new();
    to_rgb_pixels_into(nv12, width, height, &mut rgb);
    rgb
}

/// The same, into a buffer that is kept between frames instead of made for each one.
pub fn to_rgb_pixels_into(nv12: &[u8], width: usize, height: usize, rgb: &mut Vec<u8>) {
    rgb.clear();
    rgb.resize(width * height * 3, 0);
    let (luma, chroma) = nv12.split_at(width * height);
    for (row, (line, target)) in luma.chunks_exact(width).zip(rgb.chunks_exact_mut(width * 3)).enumerate() {
        let uv = &chroma[row / 2 * width..][..width];
        for ((y, uv), out) in line.chunks_exact(2).zip(uv.chunks_exact(2)).zip(target.chunks_exact_mut(6)) {
            let (u, v) = (i32::from(uv[0]) - 128, i32::from(uv[1]) - 128);
            let (red, green, blue) = (7344 * v + 2048, -873 * u - 2183 * v + 2048, 8652 * u + 2048);
            for (pixel, &y) in out.chunks_exact_mut(3).zip(y) {
                let y = (i32::from(y) - 16) * 4769;
                pixel[0] = ((y + red) >> 12).clamp(0, 255) as u8;
                pixel[1] = ((y + green) >> 12).clamp(0, 255) as u8;
                pixel[2] = ((y + blue) >> 12).clamp(0, 255) as u8;
            }
        }
    }
}

#[cfg(test)]
#[path = "compositor_tests.rs"]
mod tests;
