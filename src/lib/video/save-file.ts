interface SaveFilePickerOptions {
  suggestedName?: string;
  types?: Array<{ description: string; accept: Record<string, string[]> }>;
}

interface WindowWithFilePicker extends Window {
  showSaveFilePicker?: (options?: SaveFilePickerOptions) => Promise<FileSystemFileHandle>;
}

export function supportsFilePicker(): boolean {
  return typeof window !== "undefined" && "showSaveFilePicker" in window;
}

/** Writes in chunks so the browser can flush to disk instead of buffering the
 * whole file again on top of the blob we already hold. */
const WRITE_CHUNK_BYTES = 8 * 1024 * 1024;

async function streamToDisk(blob: Blob, fileName: string, mimeType: string): Promise<boolean> {
  const picker = (window as WindowWithFilePicker).showSaveFilePicker;
  if (!picker) return false;

  const extension = fileName.slice(fileName.lastIndexOf(".")) || ".mp4";
  let handle: FileSystemFileHandle;
  try {
    handle = await picker({
      suggestedName: fileName,
      types: [{ description: "Video", accept: { [mimeType]: [extension] } }],
    });
  } catch (error) {
    // The user dismissing the picker is a deliberate choice, not a failure to
    // fall back from — treat it as done.
    if (error instanceof DOMException && error.name === "AbortError") return true;
    return false;
  }

  const writable = await handle.createWritable();
  try {
    for (let offset = 0; offset < blob.size; offset += WRITE_CHUNK_BYTES) {
      const chunk = blob.slice(offset, Math.min(offset + WRITE_CHUNK_BYTES, blob.size));
      await writable.write(await chunk.arrayBuffer());
    }
    await writable.close();
    return true;
  } catch (error) {
    await writable.abort().catch(() => {});
    throw error;
  }
}

function downloadViaAnchor(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Revoking immediately can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Saves a result, preferring a direct-to-disk stream where the browser
 * supports it and falling back to a normal blob download everywhere else.
 * Must be called from a user gesture — the file picker requires one.
 */
export async function saveFile(blob: Blob, fileName: string, mimeType: string): Promise<void> {
  if (supportsFilePicker()) {
    try {
      const saved = await streamToDisk(blob, fileName, mimeType);
      if (saved) return;
    } catch {
      // Fall through to the anchor download rather than losing the result.
    }
  }
  downloadViaAnchor(blob, fileName);
}
