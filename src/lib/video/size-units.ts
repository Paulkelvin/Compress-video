import type { SizeUnit } from "./types";

export const BYTES_PER_KB = 1024;
export const BYTES_PER_MB = 1024 * 1024;

export function unitBytes(unit: SizeUnit): number {
  return unit === "KB" ? BYTES_PER_KB : BYTES_PER_MB;
}

/** Whichever unit keeps the number readable — "700 KB" beats "0.68 MB". */
export function preferredUnit(bytes: number): SizeUnit {
  return bytes < BYTES_PER_MB ? "KB" : "MB";
}

export function bytesToUnit(bytes: number, unit: SizeUnit): number {
  const value = bytes / unitBytes(unit);
  // One decimal is as much precision as this control deserves; more just
  // invites fiddling with a number that is a target, not a guarantee.
  return Math.round(value * 10) / 10;
}

export function unitToBytes(value: number, unit: SizeUnit): number {
  return Math.round(value * unitBytes(unit));
}

/** Formats a target for display in its own unit, without trailing ".0". */
export function formatInUnit(bytes: number, unit: SizeUnit): string {
  const value = bytesToUnit(bytes, unit);
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}
