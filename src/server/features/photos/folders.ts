import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

/** The folders that photos go through, all inside the photos folder. */
export interface PhotoFolders {
  /** Where new photos land. */
  readonly inbox: string;
  /** Each photo's own file, as <id>.jpg, to make its web versions from again. */
  readonly originals: string;
  /** What couldn't be used. */
  readonly failed: string;
  /** Each photo's web versions, as <id>/wall.webp and <id>/thumb.webp. */
  readonly web: string;
}

/** Names the four folders inside the photos folder. */
export function photoFolders(photosDir: string): PhotoFolders {
  return {
    inbox: join(photosDir, 'inbox'),
    originals: join(photosDir, 'originals'),
    failed: join(photosDir, 'failed'),
    web: join(photosDir, 'web'),
  };
}

/** Makes the folders that aren't there, and the photos folder with them. */
export async function makeFolders({
  inbox,
  originals,
  failed,
  web,
}: PhotoFolders): Promise<void> {
  for (const folder of [inbox, originals, failed, web]) {
    await mkdir(folder, { recursive: true });
  }
}

/** Whether a call on a file failed because the file isn't there. */
export function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}
