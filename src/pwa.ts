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
