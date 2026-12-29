import assert from 'node:assert/strict';
import test from 'node:test';
import './register-ts.mjs';
import { rateMetric, startWebVitals, updateClsSession } from '../src/web-vitals.ts';

test('rates Core Web Vitals using standard good/needs-improvement/poor thresholds', () => {
  assert.equal(rateMetric('LCP', 2500), 'good');
  assert.equal(rateMetric('LCP', 3200), 'needs-improvement');
  assert.equal(rateMetric('LCP', 4001), 'poor');

  assert.equal(rateMetric('INP', 200), 'good');
  assert.equal(rateMetric('INP', 350), 'needs-improvement');
  assert.equal(rateMetric('INP', 501), 'poor');

  assert.equal(rateMetric('CLS', 0.1), 'good');
  assert.equal(rateMetric('CLS', 0.2), 'needs-improvement');
  assert.equal(rateMetric('CLS', 0.26), 'poor');

  assert.equal(rateMetric('TTFB', 800), 'good');
  assert.equal(rateMetric('TTFB', 1200), 'needs-improvement');
  assert.equal(rateMetric('TTFB', 1801), 'poor');
});

test('CLS session window accumulates bursts and resets on 1s gap or 5s cap', () => {
  const session = { value: 0, start: -1, last: -1, max: 0 };
  updateClsSession(session, 100, 0.05);
  updateClsSession(session, 500, 0.04);
  assert.ok(Math.abs(session.max - 0.09) < 1e-9);
  // Gap >= 1s starts a new window; max stays 0.09.
  updateClsSession(session, 1600, 0.06);
  assert.ok(Math.abs(session.value - 0.06) < 1e-9);
  assert.ok(Math.abs(session.max - 0.09) < 1e-9);
  // Burst within 1s exceeds previous max.
  updateClsSession(session, 2000, 0.05);
  assert.ok(Math.abs(session.max - 0.11) < 1e-9);
  // Exceeding 5s window cap starts a new window.
  updateClsSession(session, 6700, 0.02);
  assert.ok(Math.abs(session.value - 0.02) < 1e-9);
  assert.ok(Math.abs(session.max - 0.11) < 1e-9);
});

test('startWebVitals is safe when PerformanceObserver is unavailable', () => {
  const stop = startWebVitals();
  assert.equal(typeof stop, 'function');
  stop();
});

test('startWebVitals drains queued entries, uses activationStart for TTFB, skips fake CLS, and flushes once', () => {
  const saved = {
    window: globalThis.window,
    document: globalThis.document,
    location: globalThis.location,
    PerformanceObserver: globalThis.PerformanceObserver,
    dispatchEvent: globalThis.dispatchEvent,
    addEventListener: globalThis.addEventListener,
    removeEventListener: globalThis.removeEventListener,
  };
  const listeners = new Map();
  const docListeners = new Map();
  const emitted = [];
  const register = (map) => (type, fn) => {
    map.set(type, [...(map.get(type) ?? []), fn]);
  };
  const unregister = (map) => (type, fn) => {
    map.set(type, (map.get(type) ?? []).filter((f) => f !== fn));
  };

  globalThis.window = {};
  globalThis.location = { pathname: '/reports' };
  globalThis.addEventListener = register(listeners);
  globalThis.removeEventListener = unregister(listeners);
  globalThis.document = {
    visibilityState: 'visible',
    addEventListener: register(docListeners),
    removeEventListener: unregister(docListeners),
  };
  globalThis.dispatchEvent = (event) => { emitted.push(event.detail); return true; };
  globalThis.PerformanceObserver = class {
    constructor(cb) { this.cb = cb; this.type = ''; }
    observe({ type }) {
      if (type === 'layout-shift') throw new Error('unsupported');
      this.type = type;
    }
    takeRecords() {
      if (this.type === 'navigation') return [{ responseStart: 320, activationStart: 20, duration: 0 }];
      if (this.type === 'largest-contentful-paint') return [{ startTime: 1200, duration: 0 }];
      if (this.type === 'event') return [{ interactionId: 7, duration: 88 }];
      return [];
    }
    disconnect() {}
  };

  try {
    startWebVitals();
    // Simulate SPA navigation before tab hides; initial path must be preserved.
    globalThis.location.pathname = '/news';
    globalThis.document.visibilityState = 'hidden';
    for (const fn of docListeners.get('visibilitychange') ?? []) fn();
    for (const fn of listeners.get('pagehide') ?? []) fn();
    assert.deepEqual(emitted, [
      { name: 'LCP', value: 1200, rating: 'good', path: '/reports' },
      { name: 'INP', value: 88, rating: 'good', path: '/reports' },
      { name: 'TTFB', value: 300, rating: 'good', path: '/reports' },
    ]);
  } finally {
    Object.assign(globalThis, saved);
  }
});
