import { Lap } from "./types";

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



export const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
export const toKm = (meters: number) => (meters / 1000).toFixed(1);

export function weightedPace(laps: Lap[]): number | null {
  const valid = laps.filter(l => l.pace != null && l.pace > 0 && l.distance > 0);
  const distance = sum(valid.map(l => l.distance));
  if (distance === 0) return null;
  return sum(valid.map(l => l.pace! * l.distance)) / distance;
}

