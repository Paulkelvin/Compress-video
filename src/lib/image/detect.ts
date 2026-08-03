/**
 * Telling a photograph from a screenshot or logo.
 *
 * This choice matters more than any quality slider. A screenshot saved as JPEG
 * gets ringing around every letter; a photograph saved as PNG is often larger
 * than the original. Guessing from the file extension is no good either, since
 * phones and screenshot tools both hand you PNGs and JPEGs alike.
 *
 * The signal is cheap: graphics use few distinct colours and change abruptly at
 * edges, photographs use thousands and change gradually.
 */

export type ImageContent = "photo" | "graphic";

export interface ContentAnalysis {
  content: ImageContent;
  uniqueColours: number;
  /** Share of neighbouring pixels differing sharply — high for text and line art. */
  hardEdgeRatio: number;
  /** Share of neighbouring pixels that are *exactly* equal. */
  flatRatio: number;
  hasTransparency: boolean;
}

/** Sampling every pixel of a 12MP photo is pointless; this is plenty. */
const MAX_SAMPLES = 40_000;
/** A jump this large between neighbours is an edge rather than a gradient. */
const EDGE_THRESHOLD = 48;

/** A palette this small belongs to line art, not a photograph. */
const PALETTE_COLOUR_CEILING = 256;

/**
 * The strongest signal by far: the share of neighbouring pixels that are
 * byte-identical. Screenshots, logos and line art are mostly flat fill, so this
 * runs high. Photographs have sensor noise in every pixel, so even a clear sky
 * almost never repeats a value exactly — this sits near zero for them, and it
 * stays reliable where a colour count alone would not.
 */
const GRAPHIC_FLAT_FLOOR = 0.2;

export function analyseContent(image: ImageData): ContentAnalysis {
  const { data, width, height } = image;
  const pixels = width * height;
  const step = Math.max(1, Math.floor(pixels / MAX_SAMPLES));

  // Colours are quantised to 5 bits per channel: exact counts would be
  // dominated by sensor noise, which every photo has and no logo does.
  const colours = new Set<number>();
  let hasTransparency = false;
  let edges = 0;
  let flat = 0;
  let comparisons = 0;

  for (let i = 0; i < pixels; i += step) {
    const offset = i * 4;
    const r = data[offset];
    const g = data[offset + 1];
    const b = data[offset + 2];
    const a = data[offset + 3];

    if (a < 250) hasTransparency = true;
    colours.add(((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3));

    // Compare against the pixel to the right, when there is one.
    const x = i % width;
    if (x + 1 < width) {
      const right = offset + 4;
      const delta =
        Math.abs(r - data[right]) +
        Math.abs(g - data[right + 1]) +
        Math.abs(b - data[right + 2]);
      if (delta > EDGE_THRESHOLD) edges++;
      if (delta === 0) flat++;
      comparisons++;
    }
  }

  const hardEdgeRatio = comparisons > 0 ? edges / comparisons : 0;
  const flatRatio = comparisons > 0 ? flat / comparisons : 0;
  const uniqueColours = colours.size;

  // Flat runs decide it, with a very low colour count as a second route in for
  // images too small or too busy to show much flatness. Edge density is
  // recorded but not used to classify: film grain and sensor noise push it just
  // as high as text does, so on its own it mislabels photographs as graphics.
  // A low colour count on its own is not enough — a foggy or monochrome
  // photograph has few colours too, and calling it a graphic would recommend a
  // lossless format and produce a file larger than the original. It only counts
  // alongside some flatness, which a photograph never has.
  const content: ImageContent =
    flatRatio > GRAPHIC_FLAT_FLOOR || (uniqueColours < PALETTE_COLOUR_CEILING && flatRatio > 0.05)
      ? "graphic"
      : "photo";

  return { content, uniqueColours, hardEdgeRatio, flatRatio, hasTransparency };
}

export interface FormatRecommendation {
  format: "jpeg" | "webp" | "avif" | "png";
  reason: string;
}

export function recommendFormat(analysis: ContentAnalysis): FormatRecommendation {
  if (analysis.content === "graphic") {
    // WebP is lossless for graphics and still well under PNG, and unlike JPEG
    // it keeps transparency and leaves no ringing around text.
    return {
      format: "webp",
      reason: analysis.hasTransparency
        ? "Looks like a graphic with transparency — WebP keeps the transparency and the crisp edges."
        : "Looks like a screenshot or graphic — WebP keeps text and lines crisp, which JPEG would blur.",
    };
  }

  return {
    format: "jpeg",
    reason: "Looks like a photo — JPEG is the safe choice and opens everywhere.",
  };
}
