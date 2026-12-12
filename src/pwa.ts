/*
 * PWA install support: service-worker registration, the deferred
 * `beforeinstallprompt` event (Chrome/Edge/Android), standalone
 * detection, and iOS detection (Safari has no install prompt — the UI
 * shows manual "Add to Home Screen" instructions instead).
 *
 * This module is import-safe outside the browser (no top-level window
 * access) so the pure detection helpers can be unit-tested in Node.
 */

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export type InstallOutcome = 'accepted' | 'dismissed' | 'unavailable';

export interface InstallState {
  /** True once the browser has offered an install prompt we can trigger. */
  canPrompt: boolean;
  /** True when already running as the installed app (standalone display). */
  installed: boolean;
  /** True when the user recently dismissed our install affordance. */
  snoozed: boolean;
}

const DISMISS_KEY = 'paripatra-install-dismissed-at';
/** Don't nag again for 30 days after a dismissal; the browser's own
 * install icon in the address bar remains available in the meantime. */
export const INSTALL_SNOOZE_MS = 30 * 24 * 60 * 60 * 1000;

/* ------------------------------------------------------------------ */
/* Pure detection helpers (injectable inputs for tests)                */
/* ------------------------------------------------------------------ */

export function detectIOS(
  userAgent: string,
  platform = '',
  maxTouchPoints = 0,
): boolean {
  if (/iphone|ipad|ipod/i.test(userAgent)) return true;
  // iPadOS 13+ reports a desktop Mac user agent; multi-touch reveals it.
  return platform === 'MacIntel' && maxTouchPoints > 1;
}

export function detectStandalone(displayStandalone: boolean, navStandalone?: boolean): boolean {
  // `navigator.standalone` is the iOS Safari equivalent of display-mode.
  return displayStandalone || navStandalone === true;
}

export function isSnoozed(dismissedAt: number | null, now: number): boolean {
  return dismissedAt !== null && now - dismissedAt < INSTALL_SNOOZE_MS;
}

/* ------------------------------------------------------------------ */
/* Browser-facing state                                                */
/* ------------------------------------------------------------------ */

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let installed = false;
let dismissedAt: number | null = null;
let captureStarted = false;
const listeners = new Set<() => void>();

function readDismissedAt(): number | null {
  try {
    const raw = window.localStorage.getItem(DISMISS_KEY);
    const parsed = raw === null ? NaN : Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function getInstallState(): InstallState {
  return {
    canPrompt: deferredPrompt !== null,
    installed,
    snoozed: isSnoozed(dismissedAt, Date.now()),
  };
}

function notify(): void {
  for (const listener of listeners) listener();
}

export function subscribeInstallState(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function isStandaloneApp(): boolean {
  if (typeof window === 'undefined') return false;
  let displayStandalone = false;
  try {
    displayStandalone = window.matchMedia('(display-mode: standalone)').matches;
  } catch {
    displayStandalone = false;
  }
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return detectStandalone(displayStandalone, nav.standalone);
}

export function isIOSDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return detectIOS(
    window.navigator.userAgent,
    window.navigator.platform,
    window.navigator.maxTouchPoints,
  );
}

/**
 * Capture the browser's install prompt. Must run as early as possible
 * (before first render) because `beforeinstallprompt` fires once,
 * around page load. Idempotent.
 */
export function initInstallCapture(): void {
  if (captureStarted || typeof window === 'undefined') return;
  captureStarted = true;
  installed = isStandaloneApp();
  dismissedAt = readDismissedAt();

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    notify();
  });

  window.addEventListener('appinstalled', () => {
    installed = true;
    deferredPrompt = null;
    notify();
  });
}

/**
 * Show the browser's native install dialog. Only ever call this from a
 * user gesture (click handler) — browsers ignore prompts otherwise.
 */
export async function promptInstall(): Promise<InstallOutcome> {
  if (!deferredPrompt) return 'unavailable';
  const promptEvent = deferredPrompt;
  deferredPrompt = null;
  notify();
  try {
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    if (choice.outcome === 'accepted') {
      installed = true;
      notify();
      return 'accepted';
    }
    snoozeInstallPrompt();
    return 'dismissed';
  } catch {
    return 'unavailable';
  }
}

export function snoozeInstallPrompt(): void {
  dismissedAt = Date.now();
  try {
    window.localStorage.setItem(DISMISS_KEY, String(dismissedAt));
  } catch {
    // Private mode etc. — snooze lasts for this page session only.
  }
  notify();
}

/**
 * Register the service worker in production builds only. In dev the
 * Vite server serves fresh modules and a SW would serve stale bundles.
 */
export function registerServiceWorker(): void {
  if (typeof window === 'undefined') return;
  if (!import.meta.env.PROD) return;
  if (!('serviceWorker' in navigator)) return;
  const register = () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((error: unknown) => {
      console.error('Paripatra service worker registration failed:', error);
    });
  };
  // The module normally executes before `load`, but guard the race where
  // it runs after the event already fired (registration would be lost).
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}
