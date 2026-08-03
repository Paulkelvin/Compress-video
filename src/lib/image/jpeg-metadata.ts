/**
 * Reading and rewriting the JPEG marker segments we care about.
 *
 * Two of them decide whether a compressed photo looks right:
 *
 * - **APP1 / EXIF** carries the orientation tag. Phones record rotation there
 *   rather than rotating the pixels, so a decoder that ignores it produces a
 *   sideways portrait photo. We bake the rotation into the pixels and rewrite
 *   the tag to 1, otherwise a viewer would rotate the already-rotated image.
 * - **APP2 / ICC** carries the colour profile. Recent iPhones shoot Display P3;
 *   dropping the profile makes a viewer read those values as sRGB, and skies
 *   go flat while skin tones shift. Large profiles are split across several
 *   APP2 segments and have to be reassembled in order.
 */

const SOI = 0xd8;
const APP1 = 0xe1;
const APP2 = 0xe2;
const SOS = 0xda;
/** Everything below this marker has no length field to skip over. */
const STANDALONE_MARKERS = new Set([0xd8, 0xd9, 0x01]);

const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00]; // "Exif\0\0"
const ICC_HEADER = "ICC_PROFILE\0";
/** Each APP2 chunk can hold this much profile after its own header. */
const ICC_CHUNK_PAYLOAD = 65519;
const ORIENTATION_TAG = 0x0112;

export interface JpegSegment {
  marker: number;
  /** Payload only — excludes the marker and the two length bytes. */
  data: Uint8Array;
}

function startsWith(bytes: Uint8Array, offset: number, prefix: number[]): boolean {
  if (offset + prefix.length > bytes.length) return false;
  return prefix.every((value, index) => bytes[offset + index] === value);
}

export function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === SOI;
}

/** Walks the marker segments up to the start of scan data. */
export function readSegments(bytes: Uint8Array): JpegSegment[] {
  if (!isJpeg(bytes)) return [];
  const segments: JpegSegment[] = [];
  let offset = 2;

  while (offset < bytes.length - 1) {
    if (bytes[offset] !== 0xff) break;
    const marker = bytes[offset + 1];
    offset += 2;

    // Fill bytes and standalone markers carry no payload.
    if (marker === 0xff || STANDALONE_MARKERS.has(marker)) continue;
    // Scan data runs to the end; nothing further to enumerate.
    if (marker === SOS) break;

    if (offset + 2 > bytes.length) break;
    const length = (bytes[offset] << 8) | bytes[offset + 1];
    if (length < 2 || offset + length > bytes.length) break;

    segments.push({ marker, data: bytes.subarray(offset + 2, offset + length) });
    offset += length;
  }

  return segments;
}

/** The raw APP1 payload, starting at the "Exif\0\0" header. */
export function findExifPayload(bytes: Uint8Array): Uint8Array | null {
  for (const segment of readSegments(bytes)) {
    if (segment.marker === APP1 && startsWith(segment.data, 0, EXIF_HEADER)) {
      return segment.data;
    }
  }
  return null;
}

interface OrientationLocation {
  /** Byte offset of the tag's value field, within the APP1 payload. */
  valueOffset: number;
  littleEndian: boolean;
  value: number;
}

/** Locates the orientation tag inside an APP1 payload, so it can be read and
 * later overwritten in place. */
function locateOrientation(exif: Uint8Array): OrientationLocation | null {
  // "Exif\0\0" then a TIFF header: byte order, 0x002A, offset to IFD0.
  const tiffStart = EXIF_HEADER.length;
  if (exif.length < tiffStart + 8) return null;

  const byteOrder = (exif[tiffStart] << 8) | exif[tiffStart + 1];
  const littleEndian = byteOrder === 0x4949; // "II"
  if (!littleEndian && byteOrder !== 0x4d4d) return null; // not "MM" either

  const view = new DataView(exif.buffer, exif.byteOffset, exif.byteLength);
  const ifdOffset = view.getUint32(tiffStart + 4, littleEndian);
  const ifdStart = tiffStart + ifdOffset;
  if (ifdStart + 2 > exif.length) return null;

  const entryCount = view.getUint16(ifdStart, littleEndian);
  for (let i = 0; i < entryCount; i++) {
    const entry = ifdStart + 2 + i * 12;
    if (entry + 12 > exif.length) break;
    if (view.getUint16(entry, littleEndian) !== ORIENTATION_TAG) continue;

    // A SHORT sits in the first two bytes of the 4-byte value field.
    const valueOffset = entry + 8;
    return { valueOffset, littleEndian, value: view.getUint16(valueOffset, littleEndian) };
  }
  return null;
}

/** EXIF orientation, 1 when absent or unreadable. */
export function readOrientation(bytes: Uint8Array): number {
  const exif = findExifPayload(bytes);
  if (!exif) return 1;
  const located = locateOrientation(exif);
  if (!located || located.value < 1 || located.value > 8) return 1;
  return located.value;
}

/**
 * Copies an APP1 payload with the orientation tag forced to 1.
 *
 * The rotation is baked into the pixels by then, so leaving the original value
 * would have viewers rotate it a second time.
 */
export function withNormalisedOrientation(exif: Uint8Array): Uint8Array {
  const copy = new Uint8Array(exif);
  const located = locateOrientation(copy);
  if (!located) return copy;
  const view = new DataView(copy.buffer, copy.byteOffset, copy.byteLength);
  view.setUint16(located.valueOffset, 1, located.littleEndian);
  return copy;
}

/**
 * Reassembles a colour profile from its APP2 chunks.
 *
 * Each chunk declares its own position and the total count. Both matter: a file
 * can carry a second, unrelated profile — an editor that appended one without
 * removing the original, say — and blindly concatenating every ICC segment
 * splices two profiles into something that is neither. Only the chunks
 * belonging to the first profile are taken, in order, and only once each.
 */
export function extractIccProfile(bytes: Uint8Array): Uint8Array | null {
  const chunks = new Map<number, Uint8Array>();
  let expectedCount = 0;

  for (const segment of readSegments(bytes)) {
    if (segment.marker !== APP2) continue;
    if (segment.data.length < ICC_HEADER.length + 2) continue;
    const header = new TextDecoder("latin1").decode(segment.data.subarray(0, ICC_HEADER.length));
    if (header !== ICC_HEADER) continue;

    // A 1-based chunk number then the chunk count, one byte each.
    const index = segment.data[ICC_HEADER.length];
    const count = segment.data[ICC_HEADER.length + 1];
    if (index < 1 || count < 1 || index > count) continue;

    if (expectedCount === 0) expectedCount = count;
    // A differing count, or a repeated index, means a second profile started.
    if (count !== expectedCount || chunks.has(index)) continue;

    chunks.set(index, segment.data.subarray(ICC_HEADER.length + 2));
    if (chunks.size === expectedCount) break;
  }

  if (chunks.size === 0) return null;

  const ordered: Uint8Array[] = [];
  for (let i = 1; i <= expectedCount; i++) {
    const chunk = chunks.get(i);
    // A gap means the profile is incomplete and would decode as nonsense.
    if (!chunk) return null;
    ordered.push(chunk);
  }

  const total = ordered.reduce((sum, chunk) => sum + chunk.length, 0);
  const profile = new Uint8Array(total);
  let offset = 0;
  for (const chunk of ordered) {
    profile.set(chunk, offset);
    offset += chunk.length;
  }
  return profile;
}

function buildSegment(marker: number, payload: Uint8Array): Uint8Array {
  const length = payload.length + 2;
  const segment = new Uint8Array(length + 2);
  segment[0] = 0xff;
  segment[1] = marker;
  segment[2] = (length >> 8) & 0xff;
  segment[3] = length & 0xff;
  segment.set(payload, 4);
  return segment;
}

function buildIccSegments(profile: Uint8Array): Uint8Array[] {
  const count = Math.ceil(profile.length / ICC_CHUNK_PAYLOAD);
  const header = new TextEncoder().encode(ICC_HEADER);
  const segments: Uint8Array[] = [];

  for (let i = 0; i < count; i++) {
    const slice = profile.subarray(i * ICC_CHUNK_PAYLOAD, (i + 1) * ICC_CHUNK_PAYLOAD);
    const payload = new Uint8Array(header.length + 2 + slice.length);
    payload.set(header, 0);
    payload[header.length] = i + 1; // chunk numbers are 1-based
    payload[header.length + 1] = count;
    payload.set(slice, header.length + 2);
    segments.push(buildSegment(APP2, payload));
  }
  return segments;
}

/**
 * Rebuilds a freshly encoded JPEG with the metadata we chose to keep.
 *
 * MozJPEG writes none of it, so the EXIF and colour profile have to be spliced
 * back in immediately after SOI, before any of the encoder's own segments.
 */
export function injectJpegMetadata(
  jpeg: Uint8Array,
  metadata: { exif?: Uint8Array | null; icc?: Uint8Array | null },
): Uint8Array {
  if (!isJpeg(jpeg)) return jpeg;

  const additions: Uint8Array[] = [];
  if (metadata.exif && metadata.exif.length > 0) {
    additions.push(buildSegment(APP1, metadata.exif));
  }
  if (metadata.icc && metadata.icc.length > 0) {
    additions.push(...buildIccSegments(metadata.icc));
  }
  if (additions.length === 0) return jpeg;

  const addedLength = additions.reduce((sum, segment) => sum + segment.length, 0);
  const out = new Uint8Array(jpeg.length + addedLength);

  out.set(jpeg.subarray(0, 2), 0); // SOI
  let offset = 2;
  for (const segment of additions) {
    out.set(segment, offset);
    offset += segment.length;
  }
  out.set(jpeg.subarray(2), offset);
  return out;
}
