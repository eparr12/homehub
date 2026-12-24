import { z } from 'zod';
import { instantSchema } from './grocery/fields.ts';

/** The one /api route that needs no identity: Docker's health check calls it (SRV-6). */
export const HEALTH_PATH = '/api/health';

const statusSchema = z.enum(['ok', 'error']);

/**
 * The last scan of the photo inbox that went through: when it ended, and how
 * many files that couldn't be used wait for someone to look at them.
 */
const photoScanSchema = z.object({
  finishedAt: instantSchema,
  failedFiles: z.int().min(0),
});

export type PhotoScan = z.infer<typeof photoScanSchema>;

/**
 * The body of GET /api/health: 200 when every part is ok, 503 otherwise. The
 * version is the commit the image was built from, or dev outside an image
 * (OBS-6). It has no photoScan until a scan has gone through since the server
 * started. A photo that fails never turns the status to error, because Docker
 * would call the whole server unhealthy for it.
 */
export const healthResponseSchema = z.object({
  status: statusSchema,
  database: statusSchema,
  version: z.string(),
  photoScan: photoScanSchema.optional(),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;
