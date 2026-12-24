import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { Outlet, useLocation, useMatch } from 'react-router';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { useThemeKey } from '../data/use-theme-key.ts';
import { WALL_PATH } from './paths.ts';

/**
 * How often an open page asks the server for a new version. An open page
 * never asks by itself, and the wall stays open for weeks.
 */
export const UPDATE_CHECK_MS = 60 * 60 * 1000;

/**
 * How long after the last keystroke the wall holds a new version back, since
 * its reload would lose a half-typed item.
 */
const TYPING_QUIET_MS = 60_000;

/** The theme that themes.css always has, which index.html starts with. */
const DEFAULT_THEME = 'default';

/** What names the theme to preview in the address, as in /wall?theme=halloween. */
const PREVIEW_PARAMETER = 'theme';

/** The parts of `window` that taking a new version and setting the theme use (TS-11). */
export interface BrowserPage {
  readonly navigator: {
    readonly serviceWorker: {
      /** The worker that controls the page, or null on a first visit. */
      readonly controller: object | null;
      addEventListener(
        type: 'controllerchange',
        listener: () => void,
        options: { once: true },
      ): void;
    };
  };
  readonly location: { reload(): void };
  readonly document: {
    readonly visibilityState: DocumentVisibilityState;
    addEventListener(
      type: 'visibilitychange' | 'input',
      listener: () => void,
    ): void;
    removeEventListener(
      type: 'visibilitychange' | 'input',
      listener: () => void,
    ): void;
    /** The html element, whose data-theme themes.css reads. */
    readonly documentElement: {
      setAttribute(name: string, value: string): void;
    };
  };
}

/** Hands `window` from main.tsx, or a fake from a test, to AppUpdates. */
export const BrowserPageContext = createContext<BrowserPage | null>(null);

/** Whether a new version is waiting, and how to take it. */
export interface AppUpdate {
  readonly isReady: boolean;
  readonly apply: () => void;
}

const AppUpdateContext = createContext<AppUpdate | null>(null);

/** The part of a ServiceWorkerRegistration that the checks use. */
interface Registration {
  update(): Promise<unknown>;
}

/**
 * The root route's component: it registers the service worker, asks for a
 * new version every hour and whenever the page becomes visible, takes one on
 * the wall at once, or once nobody has typed there for TYPING_QUIET_MS, and
 * hands it to the phone layout's prompt and to LayoutError. It stays mounted
 * when a layout below it throws, so a page that shows "Something went wrong"
 * still takes the fixed version. It sets the page's theme too, whatever it
 * shows.
 */
export function AppUpdates() {
  const page = useBrowserPage();
  const isWall = useMatch(WALL_PATH) !== null;
  const [registration, setRegistration] = useState<Registration>();
  const {
    needRefresh: [isReady],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW: (_url, registered) => {
      setRegistration(registered);
    },
    onRegisterError: (error: unknown) => {
      console.error('service worker registration failed', error);
    },
  });
  const apply = useApplyOnce(page, updateServiceWorker);
  useUpdateChecks(page.document, registration);
  useThemeAttribute(page.document);
  const isTyping = useIsTyping(page.document);

  // Nobody stands at the wall to tap a prompt, but someone typing there
  // would lose what they typed.
  useEffect(() => {
    if (isWall && isReady && !isTyping) apply();
  }, [isWall, isReady, isTyping, apply]);

  return (
    <AppUpdateContext value={{ isReady, apply }}>
      <Outlet />
    </AppUpdateContext>
  );
}

/** The waiting version, for the phone layout's prompt and LayoutError. */
export function useAppUpdate(): AppUpdate {
  const update = useContext(AppUpdateContext);
  if (update === null) {
    throw new Error('useAppUpdate needs AppUpdates above it');
  }
  return update;
}

function useBrowserPage(): BrowserPage {
  const page = useContext(BrowserPageContext);
  if (page === null) {
    throw new Error('AppUpdates needs a BrowserPageContext above it');
  }
  return page;
}

/**
 * applyUpdate for this page, once: on a wall that crashed, both the wall's
 * effect and LayoutError apply, and the page must reload only once.
 */
function useApplyOnce(
  page: BrowserPage,
  updateServiceWorker: () => Promise<void>,
): () => void {
  const hasAppliedRef = useRef(false);
  return useCallback(() => {
    if (hasAppliedRef.current) return;
    hasAppliedRef.current = true;
    applyUpdate(page, updateServiceWorker);
  }, [page, updateServiceWorker]);
}

/** Runs checkForUpdates once the worker is registered, until unmount. */
function useUpdateChecks(
  document: BrowserPage['document'],
  registration: Registration | undefined,
): void {
  useEffect(() => {
    if (registration === undefined) return;
    return checkForUpdates(document, registration);
  }, [document, registration]);
}

/**
 * Sets data-theme on the page's html element, where themes.css looks for it,
 * to the kept theme's key, and to DEFAULT_THEME when no theme shows or no
 * answer is kept yet. Until the database has been read, the page keeps what it
 * has. A key that has no palette is set as it is, and themes.css shows it in
 * the default's colors. A previewed theme goes before the kept one.
 */
function useThemeAttribute(document: BrowserPage['document']): void {
  const keptKey = useThemeKey();
  const previewedKey = usePreviewedKey();
  const key = previewedKey ?? keptKey;
  useEffect(() => {
    if (key === undefined) return;
    // Not dataset.theme: ESLint's react-hooks/immutability refuses an
    // assignment through a hook's argument.
    document.documentElement.setAttribute('data-theme', key ?? DEFAULT_THEME);
  }, [document, key]);
}

/**
 * The key of the theme that the address names in development, so that any
 * theme can be seen on any day, or null when it names none. A production build
 * never reads it: Vite writes false for DEV there.
 */
function usePreviewedKey(): string | null {
  const { search } = useLocation();
  if (!import.meta.env.DEV) return null;
  return new URLSearchParams(search).get(PREVIEW_PARAMETER);
}

/**
 * Whether someone is typing in the page: from an input event anywhere in the
 * document, which each keystroke in a field fires, as a check-off and a
 * category pick do too, and which bubbles up to it, until TYPING_QUIET_MS
 * after the last one. The listener and the wait go at unmount.
 */
function useIsTyping(document: BrowserPage['document']): boolean {
  const [isTyping, setIsTyping] = useState(false);
  useEffect(() => {
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const onInput = () => {
      setIsTyping(true);
      clearTimeout(quiet);
      quiet = setTimeout(() => {
        setIsTyping(false);
      }, TYPING_QUIET_MS);
    };
    document.addEventListener('input', onInput);
    return () => {
      document.removeEventListener('input', onInput);
      clearTimeout(quiet);
    };
  }, [document]);
  return isTyping;
}

/**
 * Moves the page to the waiting version. The plugin's own reload covers only
 * a page that a worker controlled when it loaded, so this reloads every page
 * itself.
 */
function applyUpdate(
  page: BrowserPage,
  updateServiceWorker: () => Promise<void>,
): void {
  const { serviceWorker } = page.navigator;
  // Nothing controls a page from a device's first visit, because the worker
  // doesn't claim pages, so no controllerchange would come. A reload loads
  // the new worker once it's active. On the wall the reload can come before
  // that: the old worker serves it, and the page, now controlled, takes the
  // new version on controllerchange.
  if (serviceWorker.controller === null) {
    page.location.reload();
    return;
  }
  serviceWorker.addEventListener(
    'controllerchange',
    () => {
      page.location.reload();
    },
    { once: true },
  );
  // Tells the waiting worker to take over, which fires controllerchange.
  // Voided because the plugin's updateServiceWorker never rejects.
  void updateServiceWorker();
}

/**
 * Asks for a new version every hour and whenever the page becomes visible;
 * returns a function that stops asking. The plugin reports what it finds.
 */
function checkForUpdates(
  document: BrowserPage['document'],
  registration: Registration,
): () => void {
  const check = () => {
    // Voided because askForUpdate never rejects.
    void askForUpdate(registration);
  };
  const checkIfVisible = () => {
    if (document.visibilityState === 'visible') check();
  };
  const timer = setInterval(check, UPDATE_CHECK_MS);
  document.addEventListener('visibilitychange', checkIfVisible);
  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', checkIfVisible);
  };
}

async function askForUpdate(registration: Registration): Promise<void> {
  try {
    await registration.update();
  } catch (error) {
    // update() rejects when the server can't be reached, as during an
    // outage. The next check asks again.
    console.warn('update check failed', error);
  }
}
