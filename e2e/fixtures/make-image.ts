/**
 * Image fixtures, generated in the browser so the tests carry no binaries.
 *
 * The photo case matters: a plain gradient with uniform noise has very few
 * distinct colours and reads as a graphic to any content detector. A realistic
 * photo needs varied colour fields and per-channel noise, so that neighbouring
 * pixels almost never match exactly — which is the thing that actually
 * separates photographs from screenshots.
 *
 * Runs via page.evaluate, so it must be self-contained with no imports.
 */

export interface MakeImageOptions {
  width: number;
  height: number;
  kind: "photo" | "graphic";
  type: "jpeg" | "png";
  quality?: number;
}

export const makeImageInPage = async (options: MakeImageOptions): Promise<number[]> => {
  const { width, height, kind, type, quality } = options;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;

  if (kind === "photo") {
    const gradient = context.createLinearGradient(0, 0, width, height);
    gradient.addColorStop(0, "#1b3a6b");
    gradient.addColorStop(0.45, "#c96f2a");
    gradient.addColorStop(1, "#f2e7c9");
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);

    for (let i = 0; i < 80; i++) {
      const radius = (Math.random() * Math.min(width, height)) / 4 + 16;
      const x = Math.random() * width;
      const y = Math.random() * height;
      const blob = context.createRadialGradient(x, y, 0, x, y, radius);
      const hue = Math.floor(Math.random() * 360);
      blob.addColorStop(0, `hsla(${hue}, 65%, 55%, 0.5)`);
      blob.addColorStop(1, `hsla(${hue}, 65%, 55%, 0)`);
      context.fillStyle = blob;
      context.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    }

    const image = context.getImageData(0, 0, width, height);
    for (let i = 0; i < image.data.length; i += 4) {
      image.data[i] += (Math.random() - 0.5) * 30;
      image.data[i + 1] += (Math.random() - 0.5) * 30;
      image.data[i + 2] += (Math.random() - 0.5) * 30;
    }
    context.putImageData(image, 0, 0);
  } else {
    // Flat fills and hard-edged text: the shape of a screenshot.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.fillStyle = "#1f6feb";
    context.fillRect(0, 0, width, 64);
    context.fillStyle = "#111827";
    context.font = "24px monospace";
    for (let row = 0; row < Math.floor((height - 100) / 40); row++) {
      context.fillText("const value = compress(input, { quality: 82 });", 20, 110 + row * 40);
    }
  }

  const blob: Blob = await new Promise((resolve) =>
    canvas.toBlob(
      (result) => resolve(result!),
      type === "png" ? "image/png" : "image/jpeg",
      quality ?? 0.9,
    ),
  );
  return Array.from(new Uint8Array(await blob.arrayBuffer()));
};

/**
 * A two-frame GIF, written by hand.
 *
 * Canvas cannot produce an animated GIF, and the point is only that the app
 * recognises more than one frame and declines rather than silently flattening
 * it — so a minimal valid file is enough.
 */
export const makeAnimatedGifInPage = (): number[] => {
  const bytes: number[] = [];
  const push = (...values: number[]) => bytes.push(...values);

  // Header and logical screen descriptor: 2x2, global colour table of 2.
  push(0x47, 0x49, 0x46, 0x38, 0x39, 0x61); // "GIF89a"
  push(2, 0, 2, 0); // width 2, height 2, little-endian
  push(0x80, 0, 0); // global table present, 2 entries
  push(0xff, 0x00, 0x00); // red
  push(0x00, 0x00, 0xff); // blue

  // Netscape looping extension, which is what makes it an animation.
  push(0x21, 0xff, 0x0b);
  for (const ch of "NETSCAPE2.0") push(ch.charCodeAt(0));
  push(0x03, 0x01, 0x00, 0x00, 0x00);

  for (let frame = 0; frame < 2; frame++) {
    // Graphic control extension: a delay, so it reads as animated.
    push(0x21, 0xf9, 0x04, 0x00, 0x32, 0x00, 0x00, 0x00);
    // Image descriptor — the 0x2c byte is what the app counts.
    push(0x2c, 0, 0, 0, 0, 2, 0, 2, 0, 0x00);
    // Minimal LZW data for four pixels of one colour index.
    push(0x02, 0x02, frame === 0 ? 0x4c : 0x44, 0x01, 0x00);
  }

  push(0x3b); // trailer
  return bytes;
};
