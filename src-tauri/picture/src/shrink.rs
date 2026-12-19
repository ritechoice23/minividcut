//! Smaller copies of a finished frame.

/// Makes the stream's picture from the take's when the take is a whole number of times larger,
/// as 4K is of 1080p: averaging each block is far cheaper than composing the scene again.
/// Both are NV12. Returns false when the sizes are not a whole multiple of each other.
pub fn shrink(from: &[u8], width: usize, height: usize, to: &mut [u8], small_width: usize, small_height: usize) -> bool {
    if small_width == 0 || small_height == 0 || width % small_width != 0 || height % small_height != 0 || width / small_width != height / small_height {
        return false;
    }
    let factor = width / small_width;
    if factor < 2 || small_width % 2 != 0 || small_height % 2 != 0 || from.len() < width * height * 3 / 2 || to.len() < small_width * small_height * 3 / 2 {
        return false;
    }
    let (luma, chroma) = from.split_at(width * height);
    let (small_luma, small_chroma) = to[..small_width * small_height * 3 / 2].split_at_mut(small_width * small_height);
    // Luma is one value a pixel and colour one pair for every two, so colour is the same work
    // done on pairs: a "pixel" two bytes wide.
    std::thread::scope(|scope| {
        let parts = std::thread::available_parallelism().map_or(2, |count| count.get()).clamp(1, 4);
        let rows = small_height.div_ceil(parts);
        for (index, out) in small_luma.chunks_mut(rows * small_width).enumerate() {
            scope.spawn(move || plane(luma, width, out, small_width, factor, 1, index * rows));
        }
        plane(chroma, width, small_chroma, small_width, factor, 2, 0);
    });
    true
}

/// Averages `factor` × `factor` blocks of one plane into `out`, whose first row is `first`.
/// `step` is the bytes in one sample: 1 for luma, 2 for interleaved colour.
fn plane(from: &[u8], stride: usize, out: &mut [u8], small_stride: usize, factor: usize, step: usize, first: usize) {
    let samples = small_stride / step;
    if factor == 2 {
        for (row, out) in out.chunks_exact_mut(small_stride).enumerate() {
            let top = &from[(first + row) * 2 * stride..][..stride];
            let bottom = &from[((first + row) * 2 + 1) * stride..][..stride];
            if step == 1 {
                for (pixel, (a, b)) in out.iter_mut().zip(top.chunks_exact(2).zip(bottom.chunks_exact(2))) {
                    *pixel = ((u16::from(a[0]) + u16::from(a[1]) + u16::from(b[0]) + u16::from(b[1]) + 2) >> 2) as u8;
                }
            } else {
                for (pair, (a, b)) in out.chunks_exact_mut(2).zip(top.chunks_exact(4).zip(bottom.chunks_exact(4))) {
                    pair[0] = ((u16::from(a[0]) + u16::from(a[2]) + u16::from(b[0]) + u16::from(b[2]) + 2) >> 2) as u8;
                    pair[1] = ((u16::from(a[1]) + u16::from(a[3]) + u16::from(b[1]) + u16::from(b[3]) + 2) >> 2) as u8;
                }
            }
        }
        return;
    }
    let area = (factor * factor) as u32;
    for (row, out) in out.chunks_exact_mut(small_stride).enumerate() {
        for sample in 0..samples {
            for channel in 0..step {
                let mut sum = 0u32;
                for line in 0..factor {
                    let start = ((first + row) * factor + line) * stride + sample * factor * step + channel;
                    sum += from[start..].iter().step_by(step).take(factor).map(|&value| u32::from(value)).sum::<u32>();
                }
                out[sample * step + channel] = ((sum + area / 2) / area) as u8;
            }
        }
    }
}
