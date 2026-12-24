import { ExifTool } from 'exiftool-vendored';
import { z } from 'zod';

// Long enough for the next photo of a batch, and short enough that no process
// sits idle through the days with none.
const MAX_IDLE_MS = 10_000;

// The limits that may grow, which the table leaves to this file (DATA-12).
const MAX_NAME_LENGTH = 100;
const MAX_KEYWORD_LENGTH = 64;
const MAX_KEYWORDS = 50;

// The tags that a value may come from, best first: the camera's own EXIF, then
// the XMP that Lightroom writes. A # asks for the number alone, such as 45 and
// not 45.0 mm.
const SOURCES = {
  takenLocal: [
    'EXIF:DateTimeOriginal',
    'XMP:DateTimeOriginal',
    'XMP:DateCreated',
  ],
  camera: ['EXIF:Model', 'XMP:Model'],
  lens: ['EXIF:LensModel', 'XMP:LensModel', 'XMP:Lens'],
  focalLength: ['EXIF:FocalLength#', 'XMP:FocalLength#'],
  aperture: ['EXIF:FNumber#', 'XMP:FNumber#'],
  shutter: ['EXIF:ExposureTime', 'XMP:ExposureTime'],
  iso: ['EXIF:ISO', 'XMP:ISO'],
  keywords: ['IPTC:Keywords', 'XMP:Subject'],
} as const;

const READ_ARGS = [
  // Each tag's group in its name, which tells EXIF's Model from XMP's.
  '-G',
  // Every value as text, spelled as the file spells it. Without this, text
  // that reads as a number or a boolean loses its quotes: the keyword 2026.10
  // comes as the number 2026.1, and True as the boolean true.
  '-api',
  'StructFormat=JSONQ',
  // These tags and no others, so a location in the file is never read.
  ...Object.values(SOURCES)
    .flat()
    .map((tag) => `-${tag}`),
];

// ExifTool's spelling of a date and time. A fraction and an offset from UTC
// can follow the seconds, and nothing else can: PM would change the hour.
const DATE_AND_TIME =
  /^(\d{4}):(\d\d):(\d\d) (\d\d:\d\d:\d\d)(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)?$/;

// ExifTool's spelling of an exposure time: a fraction such as 1/250, or the
// seconds, such as 0.5 or 30. It spells one of zero as 0, which is none.
const SHUTTER_SPEED = /^(?:1\/[1-9]\d*|0\.[1-9]|[1-9]\d*(?:\.\d)?)$/;

const takenLocalSchema = z
  .string()
  .regex(DATE_AND_TIME)
  .transform((text) => text.replace(DATE_AND_TIME, '$1-$2-$3T$4'))
  // Refuses a day that its month doesn't have, and an hour of 24.
  .pipe(z.iso.datetime({ local: true, precision: 0 }));

const nameSchema = z.string().trim().min(1).transform(cutName);

const aboveZeroSchema = z.coerce.number().positive();

const shutterSchema = z.string().regex(SHUTTER_SPEED);

const isoSchema = z.coerce.number().int().positive();

const keywordSchema = z.string().trim().min(1).max(MAX_KEYWORD_LENGTH);

// ExifTool's answer: the tags that the file has, each by its group and name.
const answerSchema = z.record(z.string(), z.unknown());

type Answer = z.infer<typeof answerSchema>;

/** What a photo's file says of the shot. A value that it lacks is null. */
export interface PhotoMetadata {
  /** The date and time on the camera's clock, such as 2026-11-22T16:17:14. */
  readonly takenLocal: string | null;
  readonly camera: string | null;
  readonly lens: string | null;
  /** In millimeters. */
  readonly focalLength: number | null;
  /** The f-number. */
  readonly aperture: number | null;
  /** In seconds, such as 1/250 or 0.5. */
  readonly shutter: string | null;
  readonly iso: number | null;
  readonly keywords: readonly string[];
}

/**
 * Creates the server's one ExifTool. Its one process starts with the first
 * photo, and ends once none has come for 10 s. Whoever creates it ends it
 * (SRV-8).
 */
export function createExifTool(): ExifTool {
  return new ExifTool({ maxProcs: 1, maxIdleMsPerProcess: MAX_IDLE_MS });
}

/**
 * Reads what a photo's file says of the shot. A value that can't be right
 * counts as missing, and a file that ExifTool can make no sense of has no
 * metadata. It rejects only when ExifTool itself fails, as for a file that
 * isn't there.
 */
export async function readPhotoMetadata(
  exiftool: ExifTool,
  path: string,
): Promise<PhotoMetadata> {
  const answer = answerSchema.parse(
    await exiftool.readRaw(path, { readArgs: READ_ARGS }),
  );
  return {
    takenLocal: firstValid(answer, SOURCES.takenLocal, takenLocalSchema),
    camera: firstValid(answer, SOURCES.camera, nameSchema),
    lens: firstValid(answer, SOURCES.lens, nameSchema),
    focalLength: firstValid(answer, SOURCES.focalLength, aboveZeroSchema),
    aperture: firstValid(answer, SOURCES.aperture, aboveZeroSchema),
    shutter: firstValid(answer, SOURCES.shutter, shutterSchema),
    iso: firstValid(answer, SOURCES.iso, isoSchema),
    keywords: mergeKeywords(SOURCES.keywords.map((tag) => answer[tag])),
  };
}

/** The first tag's value that can be right, or null when none can. */
function firstValid<Value>(
  answer: Answer,
  tags: readonly string[],
  schema: z.ZodType<Value>,
): Value | null {
  for (const tag of tags) {
    // The answer names a tag without the # it was asked with.
    const parsed = schema.safeParse(answer[tag.replace('#', '')]);
    if (parsed.success) return parsed.data;
  }
  return null;
}

/**
 * Joins the keywords of several tags, each of which has one, a list or none.
 * One that comes again in another letter case stays as it first came.
 */
function mergeKeywords(values: readonly unknown[]): readonly string[] {
  const keywords = new Map<string, string>();
  for (const value of values.flat()) {
    const parsed = keywordSchema.safeParse(value);
    if (!parsed.success) continue;
    const key = parsed.data.toLowerCase();
    if (!keywords.has(key)) keywords.set(key, parsed.data);
  }
  return Array.from(keywords.values()).slice(0, MAX_KEYWORDS);
}

/** Cuts a name by whole characters, so never inside an emoji, and trims it. */
function cutName(name: string): string {
  return Array.from(name).slice(0, MAX_NAME_LENGTH).join('').trimEnd();
}
