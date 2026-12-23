import { devices } from '@playwright/test';

/**
 * The wall's screen: Chrome on a desktop, at 1920 by 1080 with touch
 * (WEB-10). The wall project runs on it, and a test in another project opens
 * the wall beside its own page with it, through openDevice (fixtures.ts).
 */
export const WALL_DEVICE = {
  ...devices['Desktop Chrome'],
  viewport: { width: 1920, height: 1080 },
  hasTouch: true,
};
