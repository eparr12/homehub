/**
 * A ref callback that focuses its element as it mounts, such as a view's
 * first control as the view opens (WAI-ARIA dialog pattern). Defined once, at
 * the top level, so that React calls it only as the element mounts: a ref
 * callback made in a render is a new one each time, which React calls again.
 */
export function focusOnMount(element: HTMLElement | null): void {
  element?.focus();
}
