//! Lays the person over the new background at full size.
//!
//! Most of a picture is certainly person or certainly background, and for those cells this
//! is a copy. Only the cells along the outline are worked out per pixel, from the guided
//! filter's coefficients and the picture's own brightness, and the old background colour is
//! taken back out of their edges so no halo of it is left around the person.
use crate::compositor::Frame;
use crate::matte::{BACKGROUND, EDGE};

/// What the worker works out for one picture, on the grid.
pub struct Matte {
    pub time: i64,
    pub w: usize,
    pub h: usize,
    pub class: Vec<u8>,
    pub a: Vec<f32>,
    pub b: Vec<f32>,
    /// The old background, as luma, blue difference and red difference.
    pub old: [f32; 3],
    /// Whether a person was found at all. Without one the whole picture is background.
    pub found: bool,
}

/// Where each pixel column falls on the grid. Depends only on the sizes.
struct Columns {
    cell: Vec<u16>,
    near: Vec<u16>,
    far: Vec<u16>,
    along: Vec<f32>,
    starts: Vec<usize>,
}

impl Columns {
    fn new(width: usize, grid: usize) -> Self {
        let mut cell = Vec::with_capacity(width);
        let (mut near, mut far, mut along) = (Vec::with_capacity(width), Vec::with_capacity(width), Vec::with_capacity(width));
        for x in 0..width {
            cell.push((x * grid / width).min(grid - 1) as u16);
            let at = (((x as f32 + 0.5) * grid as f32 / width as f32) - 0.5).clamp(0.0, (grid - 1) as f32);
            near.push(at as u16);
            far.push((at as usize + 1).min(grid - 1) as u16);
            along.push(at.fract());
        }
        let starts = (0..=grid).map(|cell| (cell * width).div_ceil(grid).min(width)).collect();
        Self { cell, near, far, along, starts }
    }
}

struct Rows<'a> {
    matte: &'a Matte,
}

impl Rows<'_> {
    /// The outline's value at a pixel, from the coefficients and the pixel's brightness.
    #[inline]
    fn alpha(&self, columns: &Columns, x: usize, (r0, r1, ty): (usize, usize, f32), luma: f32) -> f32 {
        let matte = self.matte;
        let w = matte.w;
        let (x0, x1, tx) = (columns.near[x] as usize, columns.far[x] as usize, columns.along[x]);
        let mix = |values: &[f32]| {
            let top = values[r0 * w + x0] * (1.0 - tx) + values[r0 * w + x1] * tx;
            let bottom = values[r1 * w + x0] * (1.0 - tx) + values[r1 * w + x1] * tx;
            top * (1.0 - ty) + bottom * ty
        };
        (mix(&matte.a) * luma + mix(&matte.b)).clamp(0.0, 1.0)
    }
}

fn row_pair(y: f32, height: usize, grid: usize) -> (usize, usize, f32) {
    let at = (((y + 0.5) * grid as f32 / height as f32) - 0.5).clamp(0.0, (grid - 1) as f32);
    (at as usize, (at as usize + 1).min(grid - 1), at.fract())
}

/// Draws `source` over `background` (both NV12 at the same size) into `out`.
/// `mask` shows the outline as white on black instead, for tuning.
pub fn render(source: &Frame, background: &[u8], matte: &Matte, mask: bool, out: &mut Vec<u8>) {
    let (width, height) = (source.width, source.height);
    let bytes = width * height * 3 / 2;
    out.clear();
    out.extend_from_slice(&source.data[..bytes]);
    if !matte.found {
        out.copy_from_slice(&background[..bytes]);
        return;
    }
    let columns = Columns::new(width, matte.w);
    let rows = Rows { matte };
    let (luma, chroma) = out.split_at_mut(width * height);
    let (back_luma, back_chroma) = background[..bytes].split_at(width * height);
    let [old_y, old_u, old_v] = matte.old;

    for y in 0..height {
        let grid_row = (y * matte.h / height).min(matte.h - 1);
        let class = &matte.class[grid_row * matte.w..(grid_row + 1) * matte.w];
        let pair = row_pair(y as f32, height, matte.h);
        let row = &mut luma[y * width..(y + 1) * width];
        let back = &back_luma[y * width..(y + 1) * width];
        for (cell, &kind) in class.iter().enumerate() {
            let (from, to) = (columns.starts[cell], columns.starts[cell + 1]);
            if from >= to {
                continue;
            }
            match kind {
                _ if mask && kind == BACKGROUND => row[from..to].fill(16),
                _ if mask && kind != EDGE => row[from..to].fill(235),
                BACKGROUND => row[from..to].copy_from_slice(&back[from..to]),
                EDGE => {
                    for x in from..to {
                        let value = f32::from(row[x]);
                        let q = rows.alpha(&columns, x, pair, value / 255.0);
                        row[x] = if mask {
                            (16.0 + q * 219.0) as u8
                        } else if q <= 0.02 {
                            back[x]
                        } else if q >= 0.98 {
                            row[x]
                        } else {
                            (value + (1.0 - q) * (f32::from(back[x]) - old_y)).clamp(0.0, 255.0) as u8
                        };
                    }
                }
                _ => {}
            }
        }
    }

    let (chroma_width, chroma_height) = (width / 2, height / 2);
    for cy in 0..chroma_height {
        let grid_row = (cy * 2 * matte.h / height).min(matte.h - 1);
        let class = &matte.class[grid_row * matte.w..(grid_row + 1) * matte.w];
        let pair = row_pair((cy * 2) as f32 + 0.5, height, matte.h);
        let row = &mut chroma[cy * width..(cy + 1) * width];
        let back = &back_chroma[cy * width..(cy + 1) * width];
        for cx in 0..chroma_width {
            let kind = class[columns.cell[cx * 2] as usize];
            let at = cx * 2;
            if mask {
                row[at] = 128;
                row[at + 1] = 128;
                continue;
            }
            match kind {
                BACKGROUND => {
                    row[at] = back[at];
                    row[at + 1] = back[at + 1];
                }
                EDGE => {
                    // The brightness of the two by two block the colour belongs to.
                    let (x, y) = (cx * 2, cy * 2);
                    let block = [(y, x), (y, x + 1), (y + 1, x), (y + 1, x + 1)];
                    let sum: u32 = block.iter().map(|&(row, column)| u32::from(source.data[row * width + column])).sum();
                    let q = rows.alpha(&columns, x, pair, sum as f32 / 1020.0);
                    if q <= 0.02 {
                        row[at] = back[at];
                        row[at + 1] = back[at + 1];
                    } else if q < 0.98 {
                        let u = f32::from(row[at]) + (1.0 - q) * (f32::from(back[at]) - old_u);
                        let v = f32::from(row[at + 1]) + (1.0 - q) * (f32::from(back[at + 1]) - old_v);
                        row[at] = u.clamp(0.0, 255.0) as u8;
                        row[at + 1] = v.clamp(0.0, 255.0) as u8;
                    }
                }
                _ => {}
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::matte::PERSON;
    use super::*;

    fn frame(width: usize, height: usize, luma: u8, u: u8, v: u8) -> Frame {
        let mut data = vec![luma; width * height];
        for _ in 0..width * height / 4 {
            data.extend([u, v]);
        }
        Frame { width, height, data, time: 0, bt709: true, full_range: false }
    }

    fn matte(w: usize, h: usize, class: Vec<u8>) -> Matte {
        let n = w * h;
        Matte { time: 0, w, h, class, a: vec![0.0; n], b: vec![0.5; n], old: [100.0, 128.0, 128.0], found: true }
    }

    #[test]
    fn a_picture_that_is_all_person_comes_out_unchanged() {
        let source = frame(32, 16, 90, 100, 150);
        let back = frame(32, 16, 200, 128, 128);
        let mut out = Vec::new();
        render(&source, &back.data, &matte(8, 4, vec![PERSON; 32]), false, &mut out);
        assert_eq!(out, source.data);
    }

    #[test]
    fn a_picture_that_is_all_background_is_the_new_background() {
        let source = frame(32, 16, 90, 100, 150);
        let back = frame(32, 16, 200, 60, 70);
        let mut out = Vec::new();
        render(&source, &back.data, &matte(8, 4, vec![BACKGROUND; 32]), false, &mut out);
        assert_eq!(out, back.data);
        // No person found: the same, whatever the grid says.
        let mut none = matte(8, 4, vec![PERSON; 32]);
        none.found = false;
        render(&source, &back.data, &none, false, &mut out);
        assert_eq!(out, back.data);
    }

    #[test]
    fn the_left_is_person_and_the_right_is_background() {
        let source = frame(64, 16, 90, 100, 150);
        let back = frame(64, 16, 200, 60, 70);
        let class: Vec<u8> = (0..32).map(|i| if i % 8 < 4 { PERSON } else { BACKGROUND }).collect();
        let mut out = Vec::new();
        render(&source, &back.data, &matte(8, 4, class), false, &mut out);
        assert_eq!(out[5], 90);
        assert_eq!(out[60], 200);
        let chroma = 64 * 16;
        assert_eq!(&out[chroma + 4..chroma + 6], &[100, 150]);
        assert_eq!(&out[chroma + 60..chroma + 62], &[60, 70]);
    }

    #[test]
    fn an_edge_pixel_loses_the_old_background_instead_of_keeping_a_halo() {
        // A pixel that is the old background colour, half covered: its result is the new one.
        let source = frame(16, 8, 100, 128, 128);
        let back = frame(16, 8, 220, 90, 160);
        let mut half = matte(4, 2, vec![EDGE; 8]);
        half.a = vec![0.0; 8];
        half.b = vec![0.5; 8];
        let mut out = Vec::new();
        render(&source, &back.data, &half, false, &mut out);
        // 100 + 0.5 × (220 − 100) = 160.
        assert!(out[..16 * 8].iter().all(|&value| value == 160), "{}", out[0]);
        let chroma = 16 * 8;
        assert!((i32::from(out[chroma]) - 109).abs() <= 1 && (i32::from(out[chroma + 1]) - 144).abs() <= 1, "{:?}", &out[chroma..chroma + 2]);
    }

    #[test]
    fn the_mask_view_is_black_and_white() {
        let source = frame(32, 16, 90, 100, 150);
        let back = frame(32, 16, 200, 60, 70);
        let class: Vec<u8> = (0..32).map(|i| if i % 8 < 4 { PERSON } else { BACKGROUND }).collect();
        let mut out = Vec::new();
        render(&source, &back.data, &matte(8, 4, class), true, &mut out);
        assert_eq!((out[1], out[30]), (235, 16));
        assert!(out[32 * 16..].iter().all(|&value| value == 128));
    }

    #[test]
    fn grid_columns_cover_every_pixel_once() {
        for (width, grid) in [(1920, 480), (640, 160), (1000, 480), (96, 24)] {
            let columns = Columns::new(width, grid);
            assert_eq!(columns.starts[0], 0);
            assert_eq!(columns.starts[grid], width);
            assert!(columns.starts.windows(2).all(|pair| pair[0] <= pair[1]));
            assert!(columns.cell.iter().all(|&cell| (cell as usize) < grid));
        }
    }
}
