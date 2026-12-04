// First, before anything loads Dexie, which reads the global indexedDB once,
// as it loads: without one, its live queries never run, even on a database
// opened on an IDBFactory of its own. Each test still opens its own (TEST-8).
import 'fake-indexeddb/auto';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// Testing Library unmounts after each test on its own only when Vitest's
// globals are on, and they're off here (TEST-8).
afterEach(() => {
  cleanup();
});
