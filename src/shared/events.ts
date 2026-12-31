/**
 * The name of the event that tells a device to pull: the server writes it on
 * every open stream after a push that changed the grocery list, and once one of
 * us starts shopping or stops, because a pull brings that too (ADR-0005,
 * SYNC-7).
 */
export const CHANGED_EVENT = 'changed';

/**
 * The name of the event that tells a device the photos have changed: one got or
 * lost its heart, left the rotation or came into it. The app asks for the photo
 * list when it hears it, because the event says nothing more (SYNC-7).
 */
export const PHOTOS_CHANGED_EVENT = 'photos-changed';
