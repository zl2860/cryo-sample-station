import { useSyncExternalStore } from "react";
let samples = [];
const listeners = new Set();
export function addTiming(sample) {
  samples = [
    ...samples.slice(-199),
    { at: new Date().toISOString(), ...sample },
  ];
  listeners.forEach((fn) => fn());
}
export function useTimings() {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => samples,
  );
}
export function percentile(rows, key, p) {
  const values = rows
    .map((r) => r[key])
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  return values.length
    ? Math.round(values[Math.max(0, Math.ceil(values.length * p) - 1)])
    : null;
}
export function timingsCSV(rows) {
  const keys = ["at", "source", "engine", "decodeMs", "stabilityMs", "saveMs"];
  return (
    "\uFEFF" +
    [keys, ...rows.map((r) => keys.map((k) => r[k] ?? ""))]
      .map((r) => r.join(","))
      .join("\r\n")
  );
}
