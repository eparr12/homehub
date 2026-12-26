import { useSyncExternalStore } from 'react';

/**
 * Whether the theme that shows is a dark one, by its color-scheme in
 * themes.css, for what a color token can't restyle, such as a picture.
 */
export function useIsDarkTheme(): boolean {
  return useSyncExternalStore(subscribe, readIsDark);
}

/** Hears of each theme that AppUpdates.tsx sets on the page. */
function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributeFilter: ['data-theme'],
  });
  return () => {
    observer.disconnect();
  };
}

function readIsDark(): boolean {
  return getComputedStyle(document.documentElement).colorScheme === 'dark';
}
