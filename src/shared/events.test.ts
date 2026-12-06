import { describe, expect, it } from 'vitest';
import { CHANGED_EVENT } from './events.ts';

describe('CHANGED_EVENT', () => {
  // A literal, because a rename on both sides passes every other test, while
  // a device still running the version before it would listen for the old
  // name and hear nothing from the new server until it reloaded.
  it("is 'changed', the name that devices already running the app listen for", () => {
    expect(CHANGED_EVENT).toBe('changed');
  });
});
