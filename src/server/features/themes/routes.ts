import { Hono } from 'hono';
import type { IdentifiedEnv } from '../../middleware/identity.ts';
import type { ThemesService } from './service.ts';

const HTTP_OK = 200;

/**
 * The themes' route, for app.ts to mount at /api/themes below identity, so
 * that every request has a user (SEC-3). It reads nothing from the request, so
 * it has nothing to validate (SRV-2).
 */
export function createThemesRoutes(service: ThemesService) {
  return new Hono<IdentifiedEnv>().get('/current', (c) => {
    const current = service.current();
    // Null, and not left out, when no theme shows, so that a line without the
    // field is one whose request failed.
    c.set('log', c.get('log').child({ theme: current.theme?.key ?? null }));
    return c.json(current, HTTP_OK);
  });
}
