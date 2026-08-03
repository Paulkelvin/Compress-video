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

/**
 * Catches the most common way this field goes wrong: the number is left on
 * MB after typing a value meant as KB — "800" for "800 KB" while the toggle
 * is still on MB gives an 800 MB target, which is bigger than almost
 * anything, silently turns into "already small enough", and hides the
 * Compress button behind "Use it as it is" instead.
 *
 * The two units are exactly 1024x apart, a ratio real target sizes don't
 * land on by coincidence, so when the target is bigger than the source *and*
 * reading the same digits as KB would actually fit, this is almost certainly
 * a unit slip rather than someone who really wants an 800 MB target.
 */
export function suggestUnitFix(
  targetSizeBytes: number,
  unit: SizeUnit,
  sourceBytes: number,
): { bytes: number; unit: SizeUnit } | null {
  if (unit !== "MB" || targetSizeBytes < sourceBytes) return null;
  // Reading the same digits as KB instead of MB divides the byte value by
  // 1024, since N MB in bytes is 1024x what N KB in bytes is.
  const correctedBytes = targetSizeBytes / BYTES_PER_KB;
  if (correctedBytes >= sourceBytes) return null;
  return { bytes: Math.round(correctedBytes), unit: "KB" };
}
