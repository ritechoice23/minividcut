//! What the saved frame looks like. Every rectangle is normalized, so one scene
//! renders identically in the small preview and in the full-size file.
use serde::{Deserialize, Serialize};

pub const MAX_TILES: usize = 4;

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl Rect {
    pub const WHOLE: Self = Self { x: 0.0, y: 0.0, w: 1.0, h: 1.0 };
    fn whole() -> Self {
        Self::WHOLE
    }
}

/// One source in the frame. Tiles are listed from the back to the front.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tile {
    pub source: String,
    pub rect: Rect,
    /// The only part of the source that may be drawn. Zoom and pan work inside it.
    #[serde(default = "Rect::whole")]
    pub crop: Rect,
    /// 1 shows as much of the source as the tile allows, 4 is the closest crop.
    pub zoom: f64,
    /// Where the crop sits in the source, 0.5 is centered.
    pub pan_x: f64,
    pub pan_y: f64,
    /// Show the whole source inside the tile instead of filling it.
    pub fit: bool,
    pub mirror: bool,
    pub circle: bool,
    pub border: bool,
}

impl Tile {
    /// The whole source across the whole frame.
    pub fn new(source: &str) -> Self {
        Self {
            source: source.into(),
            rect: Rect::WHOLE,
            crop: Rect::WHOLE,
            zoom: 1.0,
            pan_x: 0.5,
            pan_y: 0.5,
            fit: false,
            mirror: false,
            circle: false,
            border: false,
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Scene {
    pub revision: u64,
    pub tiles: Vec<Tile>,
}

impl Scene {
    pub fn validate(&self, known: impl Fn(&str) -> bool) -> Result<(), String> {
        if self.tiles.len() > MAX_TILES {
            return Err(format!("A layout can show up to {MAX_TILES} sources."));
        }
        for tile in &self.tiles {
            // Comparisons with a number that is not finite are false, so those are refused too.
            let inside = |Rect { x, y, w, h }: Rect, least: f64| {
                x >= -1e-6 && y >= -1e-6 && x + w <= 1.000_001 && y + h <= 1.000_001 && w >= least && h >= least
            };
            if !inside(tile.rect, 0.02) {
                return Err("Keep every source inside the frame.".into());
            }
            if !inside(tile.crop, 0.01)
                || !(1.0..=4.0).contains(&tile.zoom)
                || !(0.0..=1.0).contains(&tile.pan_x)
                || !(0.0..=1.0).contains(&tile.pan_y)
            {
                return Err("That crop is outside the source.".into());
            }
            if !known(&tile.source) {
                return Err("That source is no longer available.".into());
            }
        }
        Ok(())
    }
}

/// Software picture corrections for one source.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Look {
    /// Stops, -2 to 2.
    pub exposure: f64,
    /// The rest run from -50 to 50.
    pub brightness: f64,
    pub contrast: f64,
    pub warmth: f64,
    pub saturation: f64,
    /// Green to magenta.
    pub tint: f64,
    /// Lifts or lowers the dark and the bright parts without moving black and white.
    pub shadows: f64,
    pub highlights: f64,
    /// Colour added to the shadows, midtones and highlights, as a point in a unit circle.
    pub balance: [[f64; 2]; 3],
}

impl Look {
    pub fn validate(&self) -> Result<(), String> {
        let Self { brightness, contrast, warmth, saturation, tint, shadows, highlights, .. } = *self;
        let wide = [brightness, contrast, warmth, saturation, tint, shadows, highlights];
        let valid = (-2.0..=2.0).contains(&self.exposure)
            && wide.iter().all(|value| (-50.0..=50.0).contains(value))
            && self.balance.iter().all(|[x, y]| x.hypot(*y) <= 1.001);
        valid.then_some(()).ok_or_else(|| "That adjustment is out of range.".into())
    }
}

#[test]
fn scenes_reject_anything_that_cannot_be_drawn() {
    let check = |change: &dyn Fn(&mut Tile)| {
        let mut tile = Tile::new("a");
        change(&mut tile);
        Scene { revision: 1, tiles: vec![tile] }.validate(|id| id == "a")
    };
    assert!(check(&|_| {}).is_ok());
    assert!(check(&|tile| tile.rect.x = f64::NAN).is_err());
    assert!(check(&|tile| tile.rect.x = 0.5).is_err());
    assert!(check(&|tile| tile.rect.w = 0.0).is_err());
    assert!(check(&|tile| tile.zoom = 9.0).is_err());
    assert!(check(&|tile| tile.crop = Rect { x: 0.2, y: 0.1, w: 0.5, h: 0.5 }).is_ok());
    assert!(check(&|tile| tile.crop.x = 0.2).is_err());
    assert!(check(&|tile| tile.crop.w = f64::NAN).is_err());
    assert!(check(&|tile| tile.source = "gone".into()).is_err());
    assert!(Scene { revision: 1, tiles: vec![Tile::new("a"); 5] }.validate(|_| true).is_err());
    assert!(Look { exposure: f64::INFINITY, ..Look::default() }.validate().is_err());
    assert!(Look { tint: 51.0, ..Look::default() }.validate().is_err());
    assert!(Look { balance: [[0.0; 2], [0.9, 0.9], [0.0; 2]], ..Look::default() }.validate().is_err());
}
