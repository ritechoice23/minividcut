//! Turns a whole NV12 picture by quarters, for a camera that is held or mounted sideways.

/// Pixels are copied in small squares, so neither picture is walked against the grain of the
/// memory: turning a 4K picture row by row would miss the cache on almost every pixel.
const BLOCK: usize = 32;

/// The size of a `width` by `height` picture after `quarters` clockwise quarter turns.
pub fn turned_size(width: usize, height: usize, quarters: u8) -> (usize, usize) {
    if quarters % 2 == 1 { (height, width) } else { (width, height) }
}

/// Turns tightly packed NV12 clockwise by `quarters` quarter turns into `out`.
pub fn turn(data: &[u8], width: usize, height: usize, quarters: u8, out: &mut Vec<u8>) {
    let pixels = width * height;
    out.resize(pixels + pixels / 2, 0);
    let (luma, chroma) = out.split_at_mut(pixels);
    plane::<1>(&data[..pixels], width, height, quarters, luma);
    plane::<2>(&data[pixels..pixels + pixels / 2], width / 2, height / 2, quarters, chroma);
}

/// Turns one plane whose cells are `N` bytes: one for brightness, two for a pair of colours.
fn plane<const N: usize>(from: &[u8], width: usize, height: usize, quarters: u8, to: &mut [u8]) {
    let (across, down) = turned_size(width, height, quarters);
    for top in (0..down).step_by(BLOCK) {
        for left in (0..across).step_by(BLOCK) {
            for y in top..(top + BLOCK).min(down) {
                for x in left..(left + BLOCK).min(across) {
                    let (sx, sy) = match quarters % 4 {
                        0 => (x, y),
                        1 => (y, height - 1 - x),
                        2 => (width - 1 - x, height - 1 - y),
                        _ => (width - 1 - y, x),
                    };
                    let (source, target) = ((sy * width + sx) * N, (y * across + x) * N);
                    to[target..target + N].copy_from_slice(&from[source..source + N]);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 4 by 2 pixels, numbered along the rows, with two colour pairs under them.
    const WIDE: [u8; 12] = [1, 2, 3, 4, 5, 6, 7, 8, 50, 51, 60, 61];

    fn turned(quarters: u8) -> Vec<u8> {
        let mut out = Vec::new();
        turn(&WIDE, 4, 2, quarters, &mut out);
        out
    }

    #[test]
    fn a_quarter_turn_puts_the_left_side_on_top() {
        assert_eq!(turned_size(4, 2, 1), (2, 4));
        assert_eq!(turned(1), [5, 1, 6, 2, 7, 3, 8, 4, 50, 51, 60, 61]);
        assert_eq!(turned(2), [8, 7, 6, 5, 4, 3, 2, 1, 60, 61, 50, 51]);
        assert_eq!(turned(3), [4, 8, 3, 7, 2, 6, 1, 5, 60, 61, 50, 51]);
        assert_eq!(turned(0), WIDE);
    }

    #[test]
    fn turning_there_and_back_changes_nothing() {
        let (width, height) = (130, 70);
        let data: Vec<u8> = (0..width * height * 3 / 2).map(|index| (index * 31 % 251) as u8).collect();
        for quarters in 1..4 {
            let (mut once, mut back) = (Vec::new(), Vec::new());
            turn(&data, width, height, quarters, &mut once);
            let (across, down) = turned_size(width, height, quarters);
            turn(&once, across, down, 4 - quarters, &mut back);
            assert_eq!(back, data, "{quarters} quarters");
        }
    }
}
