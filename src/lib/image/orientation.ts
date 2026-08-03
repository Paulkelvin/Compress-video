/**
 * Baking EXIF orientation into the pixels.
 *
 * Orientation values 1-8 combine a flip and a rotation. Values 5-8 swap width
 * and height. Applying this at decode time and writing the tag back as 1 is
 * what stops portrait phone photos coming out sideways.
 */

/** True when the orientation exchanges the axes. */
export function swapsAxes(orientation: number): boolean {
  return orientation >= 5 && orientation <= 8;
}

export function applyOrientation(image: ImageData, orientation: number): ImageData {
  if (orientation <= 1 || orientation > 8) return image;

  const { width, height, data } = image;
  const outWidth = swapsAxes(orientation) ? height : width;
  const outHeight = swapsAxes(orientation) ? width : height;
  const out = new Uint8ClampedArray(outWidth * outHeight * 4);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let targetX: number;
      let targetY: number;

      switch (orientation) {
        case 2: // mirrored
          targetX = width - 1 - x;
          targetY = y;
          break;
        case 3: // 180°
          targetX = width - 1 - x;
          targetY = height - 1 - y;
          break;
        case 4: // mirrored vertically
          targetX = x;
          targetY = height - 1 - y;
          break;
        case 5: // mirrored then 90° clockwise
          targetX = y;
          targetY = x;
          break;
        case 6: // 90° clockwise
          targetX = height - 1 - y;
          targetY = x;
          break;
        case 7: // mirrored then 90° anticlockwise
          targetX = height - 1 - y;
          targetY = width - 1 - x;
          break;
        case 8: // 90° anticlockwise
          targetX = y;
          targetY = width - 1 - x;
          break;
        default:
          targetX = x;
          targetY = y;
      }

      const from = (y * width + x) * 4;
      const to = (targetY * outWidth + targetX) * 4;
      out[to] = data[from];
      out[to + 1] = data[from + 1];
      out[to + 2] = data[from + 2];
      out[to + 3] = data[from + 3];
    }
  }

  return { data: out, width: outWidth, height: outHeight, colorSpace: "srgb" } as ImageData;
}
