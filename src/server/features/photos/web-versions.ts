import sharp, { type Sharp } from 'sharp';

interface Box {
  readonly width: number;
  readonly height: number;
}

// The wall's whole screen.
const WALL_BOX: Box = { width: 1920, height: 1080 };
const THUMB_BOX: Box = { width: 400, height: 400 };
// A little above WebP's usual 80, because the photos are what the wall is for.
const WEBP_QUALITY = 85;
// Above what any full-frame camera takes. sharp refuses a larger photo by the
// size in its header, before it reads a pixel (SEC-5).
const MAX_PIXELS = 100_000_000;

/** A photo's own size, upright, and its two versions as WebP. */
export interface WebVersions {
  readonly width: number;
  readonly height: number;
  readonly wall: Buffer;
  readonly thumb: Buffer;
}

export type WebVersionsResult =
  | { readonly ok: true; readonly value: WebVersions }
  | { readonly ok: false; readonly error: string };

/**
 * Makes the versions of a photo that the screens show, from its file's bytes:
 * upright, never cropped or enlarged, in sRGB, and with nothing kept but the
 * pixels (SEC-6). A file that sharp can't read is refused, with the reason in
 * one line. That includes a JPEG that ends early, by sharp's default failOn.
 */
export async function makeWebVersions(
  jpeg: Buffer,
): Promise<WebVersionsResult> {
  try {
    // Inside the try, because sharp throws at once for an empty file.
    const photo = sharp(jpeg, {
      autoOrient: true,
      limitInputPixels: MAX_PIXELS,
    });
    const { width, height } = (await photo.metadata()).autoOrient;
    // One after the other, because libvips keeps one list of errors for the
    // whole process: two at once would mix up why a photo was refused.
    const wall = await makeVersion(photo, WALL_BOX);
    const thumb = await makeVersion(photo, THUMB_BOX);
    return { ok: true, value: { width, height, wall, thumb } };
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return { ok: false, error: firstLine(error.message) };
  }
}

/**
 * Fits a photo inside a box, as WebP. sharp turns the colors into sRGB and
 * leaves out all metadata by itself, as long as nothing here asks to keep any.
 */
function makeVersion(photo: Sharp, box: Box): Promise<Buffer> {
  return photo
    .clone()
    .resize({ ...box, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: WEBP_QUALITY })
    .toBuffer();
}

/** libvips repeats itself on the lines below the first. */
function firstLine(message: string): string {
  return message.replace(/\n.*$/s, '');
}
