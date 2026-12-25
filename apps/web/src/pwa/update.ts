/**
 * New versions of the installed app (issue #13).
 *
 * A new deploy is downloaded in the background. A page that was just opened,
 * with nothing going on yet, moves to it by itself; any other is told, and the
 * player chooses when (UpdatePrompt): it may be a match in progress, or a
 * phone that is filming. The match is in IndexedDB and resumes after the
 * reload; a pairing does not.
 *
 * A browser looks for a new service worker when a page is opened, but an
 * installed app can stay open on one page for days: it is asked again every
 * hour, and whenever the app comes back to the screen.
 */

import { ref } from 'vue';

const CHECK_EVERY_MS = 60 * 60 * 1000;

/** A new version is there, and this page is still the old one. */
export const updateReady = ref(false);

/** This device is filming for a computer. */
export const filming = ref(false);

/** Pages this young have only just been opened. */
const JUST_OPENED_MS = 20_000;
export const justOpened = () => performance.now() < JUST_OPENED_MS;

/** Registers the service worker. In the built app only: development has none. */
export async function startUpdates(): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  const { registerSW } = await import('virtual:pwa-register');
  registerSW({
    onNeedReload: () => {
      updateReady.value = true;
    },
    onRegisteredSW(_url, registration) {
      if (!registration) return;
      const check = () => {
        if (navigator.onLine) void registration.update().catch(() => undefined);
      };
      setInterval(check, CHECK_EVERY_MS);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') check();
      });
    },
  });
}

/** Moves to the new version: the page reloads into it. */
export function applyUpdate(): void {
  location.reload();
}
