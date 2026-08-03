/**
 * Sharing the result straight into another app.
 *
 * On a phone this is the whole point: the user's actual task is "get this into
 * WhatsApp", and the download-then-find-it-in-Files detour is most of the
 * friction. `navigator.share` with a file hands it directly to the share
 * sheet.
 */

export function canShareFile(file: File): boolean {
  if (typeof navigator === "undefined") return false;
  if (typeof navigator.share !== "function") return false;
  // canShare is the only reliable check: some browsers expose share() but
  // reject files, and finding that out by throwing mid-gesture is too late.
  if (typeof navigator.canShare !== "function") return false;
  try {
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

export type ShareOutcome = "shared" | "dismissed" | "unsupported" | "failed";

/** Must be called from a user gesture. */
export async function shareFile(file: File, title: string): Promise<ShareOutcome> {
  if (!canShareFile(file)) return "unsupported";
  try {
    await navigator.share({ files: [file], title });
    return "shared";
  } catch (error) {
    // Dismissing the share sheet is a choice, not an error to report.
    if (error instanceof DOMException && error.name === "AbortError") return "dismissed";
    return "failed";
  }
}

export function blobToFile(blob: Blob, fileName: string, mimeType: string): File {
  return new File([blob], fileName, { type: mimeType });
}
