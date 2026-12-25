import type { ListedPhoto } from '../../data/photo-list.ts';

/**
 * What the placard says of a photo, in up to three lines: the camera's name,
 * how it was set, and the keywords. Undefined for a photo that says nothing of
 * itself.
 */
export function describePhoto(
  photo: ListedPhoto,
): readonly string[] | undefined {
  const lines = [
    photo.camera ?? '',
    describeSettings(photo),
    photo.keywords.join(', '),
  ].filter((line) => line !== '');
  return lines.length === 0 ? undefined : lines;
}

/** How the camera was set, as far as the photo says, such as 50 mm · f/1.8. */
function describeSettings({
  focalLength,
  aperture,
  shutter,
  iso,
}: ListedPhoto): string {
  return [
    focalLength === null ? '' : `${describeNumber(focalLength)} mm`,
    aperture === null ? '' : `f/${describeNumber(aperture)}`,
    shutter === null ? '' : `${shutter} s`,
    iso === null ? '' : `ISO ${String(iso)}`,
  ]
    .filter((setting) => setting !== '')
    .join(' · ');
}

/** A number with one digit after the point, such as 1.8, and none when it's whole, such as 50. */
function describeNumber(value: number): string {
  return String(Number(value.toFixed(1)));
}
