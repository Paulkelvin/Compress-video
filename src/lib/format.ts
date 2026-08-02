export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex++;
  }
  return `${value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2)} ${units[unitIndex]}`;
}

export function formatDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return "0:00";
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = Math.floor(totalSeconds % 60);
  const mm = hours > 0 ? String(minutes).padStart(2, "0") : String(minutes);
  const ss = String(seconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function formatEta(seconds: number | null): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return "";
  if (seconds < 60) return `${Math.ceil(seconds)}s left`;
  const minutes = Math.round(seconds / 60);
  return `${minutes} min left`;
}

export function formatPercent(fraction: number): string {
  const pct = Math.max(0, Math.min(100, Math.round(fraction * 100)));
  return `${pct}%`;
}

/**
 * Re-encoding an already-efficient file can leave it the same size or larger.
 * Saying "-140% smaller" in that case is worse than saying nothing, so growth
 * and negligible change get their own wording.
 */
export function reductionLabel(originalBytes: number, newBytes: number): string {
  if (originalBytes <= 0) return "";
  const sizes = `${formatBytes(originalBytes)} → ${formatBytes(newBytes)}`;
  const pct = Math.round((1 - newBytes / originalBytes) * 100);

  if (pct >= 1) return `${sizes} (${pct}% smaller)`;
  if (pct <= -1) return `${sizes} (${Math.abs(pct)}% bigger)`;
  return `${sizes} (about the same)`;
}
