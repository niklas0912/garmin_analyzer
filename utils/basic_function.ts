export function formatDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) {
    throw new RangeError("Die Eingabe muss eine nicht-negative Zahl sein.");
  }

  const secs = Math.floor(totalSeconds);
  const h = Math.floor(secs / 3600);
  const min = Math.floor((secs % 3600) / 60);
  const s = secs % 60;

  const pad = (n: number): string => n.toString().padStart(2, "0");

  return h > 0
    ? `${h}:${pad(min)}:${pad(s)}`
    : `${min}:${pad(s)}`;
}