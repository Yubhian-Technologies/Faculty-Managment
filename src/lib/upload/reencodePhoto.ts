import sharp from "sharp";

// A profile / staff photo is re-made from its pixels before it is stored: whatever the browser claimed, only a real
// picture gets through, and camera / GPS data is dropped. The format is kept (a PNG stays transparent).
export const MAX_PHOTO_WIDTH = 800;

const FORMATS = { jpeg: { ext: "jpg", contentType: "image/jpeg" }, png: { ext: "png", contentType: "image/png" }, webp: { ext: "webp", contentType: "image/webp" } } as const;

/** Null = not a picture in an accepted format. */
export async function reencodePhoto(
  bytes: Buffer,
  accept: readonly (keyof typeof FORMATS)[],
): Promise<{ data: Buffer; ext: string; contentType: string } | null> {
  try {
    const format = (await sharp(bytes).metadata()).format as keyof typeof FORMATS;
    if (!accept.includes(format)) return null;
    const data = await sharp(bytes).rotate().resize({ width: MAX_PHOTO_WIDTH, withoutEnlargement: true }).toFormat(format, { quality: 85 }).toBuffer();
    return { data, ...FORMATS[format] };
  } catch {
    return null;
  }
}
