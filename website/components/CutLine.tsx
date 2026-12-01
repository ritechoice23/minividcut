// The hero motif: a long recording laid out as a timeline. A playhead sweeps
// across it and the moments Smart Split would keep light up in lime.

const BARS = 56;
// [start, end) bar ranges for the three highlighted clips
const CLIPS: [number, number, string][] = [
  [7, 16, "01 · 23s"],
  [24, 33, "02 · 27s"],
  [41, 48, "03 · 11s"],
];

function height(i: number) {
  // Deterministic "waveform" so server and client markup always match.
  const v = Math.abs(Math.sin(i * 1.7) * 0.55 + Math.sin(i * 0.43) * 0.45);
  return 22 + Math.round(v * 62);
}

export function CutLine() {
  return (
    <div className="cutline" role="img" aria-label="A long recording with three highlighted clips picked out of it">
      <div className="cutline-strip">
        {Array.from({ length: BARS }, (_, i) => {
          const clip = CLIPS.findIndex(([a, b]) => i >= a && i < b);
          return (
            <i
              key={i}
              className={clip >= 0 ? "bar bar-clip" : "bar"}
              style={{ height: `${height(i)}%`, ["--d" as string]: `${(i / BARS) * 5.2 + 0.5}s` }}
            />
          );
        })}
        <b className="playhead" />
      </div>
      <div className="cutline-labels" aria-hidden="true">
        {CLIPS.map(([a, b, label]) => (
          <span key={label} style={{ left: `${(a / BARS) * 100}%`, width: `${((b - a) / BARS) * 100}%` }}>
            {label}
          </span>
        ))}
      </div>
    </div>
  );
}
