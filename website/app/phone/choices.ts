// What the phone decides for itself: how large a picture to send, and which way up it is.

/** What the computer asks for. The last three are missing from older versions of the app. */
export type Ask = {
  width: number; height: number; fps: number; bitrate: number;
  /** The most, by its short side, that is any use to the recording. */
  most?: number;
  /** The computer cannot keep up with anything larger. */
  limit?: number;
  hold?: string;
};

/** "best" sends all the camera has, "match" what the recording needs, a number that size. */
export type Quality = "best" | "match" | number;

/** Enough for a sharp picture without heating the phone. A larger size is one tap away. */
export const START: Quality = 720;

export const SIZES = [2160, 1440, 1080, 720, 480];
export const sizeLabel = (short: number) => short === 2160 ? "4K" : short + "p";

/** The sizes worth offering for a camera. One that does not say what it can do gets the usual ones. */
export function sizesFor(short: number | undefined) {
  if (!short) return [1080, 720, 480];
  const sizes = SIZES.filter(size => size <= short);
  return sizes.length ? sizes : [short];
}

/** What the size menu shows as chosen. A camera smaller than the choice sends all it has. */
export const shown = (quality: Quality, sizes: number[]): Quality =>
  typeof quality !== "number" || !sizes.length || sizes.includes(quality) ? quality : sizes.find(size => size < quality) ?? sizes[0];

/** The short side to send. `ceiling` is what this phone has shown it can keep up with. */
export function shortFor(quality: Quality, ask: Ask, ceiling = 2160) {
  const needed = Math.min(ask.width, ask.height);
  const wanted = quality === "best" ? ask.most ?? needed : quality === "match" ? needed : quality;
  return Math.min(wanted, ask.limit ?? 2160, ceiling);
}

export const lower = (short: number) => SIZES.find(size => size < short && size >= 720) ?? short;

/** 10 Mb/s at 1080p30, more for more pixels, up to what a home Wi-Fi carries easily. */
export const bitrateFor = (short: number, fps: number) =>
  Math.round(Math.min(24_000_000, Math.max(1_000_000, 10_000_000 * (short / 1080) ** 2 * fps / 30)));

/**
 * Clockwise quarter turns that put the picture upright. A browser turns the picture along with
 * the page, so this is only needed when the phone's screen is locked while it is held sideways.
 * `x` and `y` are gravity along the screen, `angle` is how far the page has turned already.
 * Returns null when the phone lies too flat to tell.
 */
export function tiltFor(x: number, y: number, angle: number, front: boolean) {
  const side = Math.max(Math.abs(x), Math.abs(y));
  if (side < 6 || Math.abs(Math.abs(x) - Math.abs(y)) < 3) return null;
  const held = Math.abs(y) > Math.abs(x) ? (y > 0 ? 0 : 2) : x > 0 ? 1 : 3;
  const missed = (held - Math.round(angle / 90) + 8) % 4;
  // The front camera looks the other way, so it sees the phone turn the other way.
  return front ? missed : (4 - missed) % 4;
}

/** Said when the picture's shape does not suit its place in the recording. */
export function holdHint(hold: string | undefined, width: number, height: number, turn: number) {
  if (!width || !height || width === height) return "";
  const wide = (width > height) !== (turn % 2 === 1);
  if (hold === "landscape" && !wide) return "Turn your phone sideways to fill the picture.";
  if (hold === "portrait" && wide) return "Hold your phone upright to fill the picture.";
  return "";
}
