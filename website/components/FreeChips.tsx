import { FREE_POINTS } from "@/lib/pages";

export function FreeChips({ center = false }: { center?: boolean }) {
  return (
    <ul className={center ? "chips chips-center" : "chips"} aria-label="Free, with no catch">
      {FREE_POINTS.map((p, i) => (
        <li key={p} className={i === 0 ? "chip-hot" : undefined}>
          {p}
        </li>
      ))}
    </ul>
  );
}
