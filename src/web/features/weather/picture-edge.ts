/**
 * An edge around a picture of the weather, 1 px on each side in the muted
 * text's color, because a cloud, fog or wind is nearly the color of a light
 * card, and the picture may be all that says which it is (WEB-6). It's one long
 * literal, because Tailwind finds a class only when it's whole.
 */
export const PICTURE_EDGE =
  '[filter:drop-shadow(1px_0_var(--text-muted))_drop-shadow(-1px_0_var(--text-muted))_drop-shadow(0_1px_var(--text-muted))_drop-shadow(0_-1px_var(--text-muted))]';
