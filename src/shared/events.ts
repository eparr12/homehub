/**
 * The name of the event that tells a device the grocery list has changed:
 * the server writes it on every open stream after a push that changed an
 * item, and the app pulls when it hears it (ADR-0005, SYNC-7).
 */
export const CHANGED_EVENT = 'changed';
