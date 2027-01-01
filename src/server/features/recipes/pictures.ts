import sharp, { type Sharp } from 'sharp';
import { isJpeg } from '../../../shared/photos.ts';

// All that Claude sees of a picture's longer side
// (https://platform.claude.com/docs/en/build-with-claude/vision).
const MAX_SIDE_PX = 2576;
// With every color at its full size (4:4:4), because a thin red line, such as a
// fraction's in a recipe that's printed in red, is pink without it.
const JPEG_QUALITY = 90;
// Above what our phones take. sharp refuses a larger picture by the size in its
// header, before it reads a pixel (SEC-5).
const MAX_PIXELS = 100_000_000;

// How every PNG starts.
const PNG_START = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

// A screenshot that scrolls is taller than any phone's screen. By its width:
const MAX_UNCUT_HEIGHT = 2.5;
const PIECE_HEIGHT = 2;
// Several lines of text, so that one at a cut is whole in one of the two.
const OVERLAP = 0.2;
// Over all the files, because each is paid for. It's some seventeen screens.
const MAX_PIECES = 20;

/** What's made of a recipe's files (TS-7). */
export type PreparedPictures =
  | {
      readonly ok: true;
      /** JPEGs, in the files' order and from the top of each to its end. */
      readonly value: readonly Buffer[];
    }
  | { readonly ok: false; readonly error: 'too-long' }
  | {
      readonly ok: false;
      readonly error: 'not-a-picture';
      /** What sharp said, for a file that got as far. */
      readonly cause?: Error;
    };

/** The pieces that a picture is cut into. */
interface Cut {
  readonly count: number;
  readonly height: number;
  /** How far a piece starts below the one before. */
  readonly step: number;
}

/**
 * Makes what Claude gets of a recipe's files: JPEGs, upright, on white where a
 * picture was see-through, no larger than Claude sees them, and with nothing
 * kept but the pixels, because a phone writes into each photo where it was
 * taken (SEC-6). A screenshot that scrolls is cut into pieces that overlap,
 * because shrunk whole it couldn't be read.
 */
export async function preparePictures(
  files: readonly Uint8Array[],
): Promise<PreparedPictures> {
  const pictures: Buffer[] = [];
  // One after the other, so that six photos need the memory of one.
  for (const file of files) {
    const prepared = await prepareFile(file, MAX_PIECES - pictures.length);
    if (!prepared.ok) return prepared;
    pictures.push(...prepared.value);
  }
  return { ok: true, value: pictures };
}

/** Makes the pictures of one file, or refuses it when they're more than `room`. */
async function prepareFile(
  file: Uint8Array,
  room: number,
): Promise<PreparedPictures> {
  // sharp would read an SVG, which can name other files, so nothing else gets
  // that far (SEC-5).
  if (!isJpeg(file) && !isPng(file)) {
    return { ok: false, error: 'not-a-picture' };
  }
  try {
    const picture = sharp(file, {
      autoOrient: true,
      limitInputPixels: MAX_PIXELS,
    });
    const { width, height } = (await picture.metadata()).autoOrient;
    const cut = planCut(width, height);
    if (cut.count > room) return { ok: false, error: 'too-long' };
    const pieces: Buffer[] = [];
    for (let index = 0; index < cut.count; index += 1) {
      // The last one ends where the picture does.
      const top = Math.min(index * cut.step, height - cut.height);
      pieces.push(
        await makePiece(picture, { left: 0, top, width, height: cut.height }),
      );
    }
    return { ok: true, value: pieces };
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return { ok: false, error: 'not-a-picture', cause: error };
  }
}

/** How a picture is cut, which for most is not at all. */
function planCut(width: number, height: number): Cut {
  if (height <= MAX_SIDE_PX || height <= MAX_UNCUT_HEIGHT * width) {
    return { count: 1, height, step: height };
  }
  const pieceHeight = PIECE_HEIGHT * width;
  const step = pieceHeight - Math.round(OVERLAP * width);
  const count = 1 + Math.ceil((height - pieceHeight) / step);
  return { count, height: pieceHeight, step };
}

/**
 * One piece as a JPEG. sharp turns the colors into sRGB and leaves out all
 * metadata by itself, as long as nothing here asks to keep any.
 */
function makePiece(
  picture: Sharp,
  piece: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  },
): Promise<Buffer> {
  return picture
    .clone()
    .extract(piece)
    .resize({
      width: MAX_SIDE_PX,
      height: MAX_SIDE_PX,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .flatten({ background: 'white' })
    .jpeg({ quality: JPEG_QUALITY, chromaSubsampling: '4:4:4' })
    .toBuffer();
}

function isPng(bytes: Uint8Array): boolean {
  return PNG_START.every((byte, index) => bytes[index] === byte);
}
