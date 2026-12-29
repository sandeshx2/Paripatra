export type VitalName = 'LCP' | 'INP' | 'CLS' | 'TTFB';
export type VitalRating = 'good' | 'needs-improvement' | 'poor';

export interface WebVitalMetric {
  name: VitalName;
  value: number;
  rating: VitalRating;
  path: string;
}

const THRESHOLDS: Record<VitalName, readonly [number, number]> = {
  LCP: [2500, 4000], INP: [200, 500], CLS: [0.1, 0.25], TTFB: [800, 1800],
};

export const rateMetric = (n: VitalName, v: number): VitalRating =>
  v <= THRESHOLDS[n][0] ? 'good' : v <= THRESHOLDS[n][1] ? 'needs-improvement' : 'poor';

export interface ClsSession { value: number; start: number; last: number; max: number }

export function updateClsSession(s: ClsSession, t: number, v: number): ClsSession {
  s.value = s.start >= 0 && t - s.last < 1000 && t - s.start < 5000 ? s.value + v : ((s.start = t), v);
  s.last = t;
  if (s.value > s.max) s.max = s.value;
  return s;
}

type E = PerformanceEntry & {
  value?: number; hadRecentInput?: boolean; interactionId?: number;
  duration: number; responseStart?: number; activationStart?: number;
};

export function startWebVitals(endpoint?: string): () => void {
  if (typeof window === 'undefined' || typeof PerformanceObserver === 'undefined') return () => {};
  const path = location.pathname;
  const cls: ClsSession = { value: 0, start: -1, last: -1, max: 0 };
  const val: Partial<Record<VitalName, number>> = {};
  let flushed = 0;
  const obs: Array<[PerformanceObserver, (e: E[]) => void]> = [];
  const doc = document;
  const watch = (type: string, cb: (e: E[]) => void, extra?: object) => {
    try {
      const o = new PerformanceObserver((l) => cb(l.getEntries() as E[]));
      o.observe({ type, buffered: true, ...extra } as PerformanceObserverInit);
      obs.push([o, cb]);
      return 1;
    } catch { return 0; }
  };

  watch('largest-contentful-paint', (es) => es.length && (val.LCP = es[es.length - 1].startTime));
  const hasCls = watch('layout-shift', (es) => es.forEach((e) => !e.hadRecentInput && e.value! > 0 && updateClsSession(cls, e.startTime, e.value!)));
  watch('event', (es) => es.forEach((e) => e.interactionId && e.duration > (val.INP ?? -1) && (val.INP = e.duration)), { durationThreshold: 40 });
  watch('navigation', (es) => es[0] && (val.TTFB = Math.max(0, es[0].responseStart! - (es[0].activationStart || 0))));

  const onVis = () => doc.visibilityState === 'hidden' && flush();
  const cleanup = () => {
    doc.removeEventListener('visibilitychange', onVis);
    removeEventListener('pagehide', flush);
    obs.forEach(([o]) => o.disconnect());
  };
  const flush = () => {
    if (flushed) return;
    flushed = 1;
    obs.forEach(([o, cb]) => o.takeRecords && cb(o.takeRecords() as E[]));
    cleanup();
    if (hasCls) val.CLS = cls.max;
    (Object.keys(val) as VitalName[]).forEach((name) => {
      const raw = val[name]!;
      const value = name === 'CLS' ? Math.round(raw * 1000) / 1000 : Math.round(raw);
      const detail: WebVitalMetric = { name, value, rating: rateMetric(name, value), path };
      dispatchEvent(new CustomEvent('paripatra:web-vital', { detail }));
      if (performance.mark) performance.mark(`web-vital:${name}:${value}:${detail.rating}`);
      if (endpoint) {
        const body = JSON.stringify(detail);
        if (!navigator.sendBeacon || !navigator.sendBeacon(endpoint, body))
          fetch(endpoint, { method: 'POST', body, keepalive: true }).catch(() => {});
      }
    });
  };

  doc.addEventListener('visibilitychange', onVis);
  addEventListener('pagehide', flush);
  return cleanup;
}
