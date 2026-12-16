import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { normalizeFeedItem } from '../src/utils.ts';

// The calendar module uses extensionless TS imports (resolved by Vite/TS in
// the app). Mirror that resolution when this script runs under Node.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith('file://')
    ) {
      const tsUrl = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(tsUrl))) {
        return nextResolve(tsUrl.href, context);
      }
    }
    return nextResolve(specifier, context);
  },
});

export const METRIC_DEFINITIONS = Object.freeze({
  'feed.normalize.recent.30.median_ms_per_item': {
    label: 'Feed normalize · recent · 30 items',
    unit: 'ms/item',
    kind: 'timing',
    weight: 1,
  },
  'feed.normalize.recent.250.median_ms_per_item': {
    label: 'Feed normalize · recent · 250 items',
    unit: 'ms/item',
    kind: 'timing',
    weight: 1,
  },
  'feed.normalize.recent.1000.median_ms_per_item': {
    label: 'Feed normalize · recent · 1,000 items',
    unit: 'ms/item',
    kind: 'timing',
    weight: 1,
  },
  'feed.normalize.archived.30.median_ms_per_item': {
    label: 'Feed normalize · archived · 30 items',
    unit: 'ms/item',
    kind: 'timing',
    weight: 1,
  },
  'feed.normalize.archived.250.median_ms_per_item': {
    label: 'Feed normalize · archived · 250 items',
    unit: 'ms/item',
    kind: 'timing',
    weight: 1,
  },
  'feed.normalize.archived.1000.median_ms_per_item': {
    label: 'Feed normalize · archived · 1,000 items',
    unit: 'ms/item',
    kind: 'timing',
    weight: 1,
  },
  'calendar.formatAdDate.median_ms_per_call': {
    label: 'Calendar format AD date',
    unit: 'ms/call',
    kind: 'timing',
    weight: 1,
  },
  'calendar.describeSelectedDay.median_ms_per_call': {
    label: 'Calendar describe selected day',
    unit: 'ms/call',
    kind: 'timing',
    weight: 1,
  },
  'asset.js.total_gzip_bytes': {
    label: 'Production JavaScript (all, gzip)',
    unit: 'B',
    kind: 'asset',
    weight: 1,
  },
  'asset.js.main_gzip_bytes': {
    label: 'Production JavaScript (main entry, gzip)',
    unit: 'B',
    kind: 'asset',
    weight: 1,
  },
  'asset.js.feed_frame_gzip_bytes': {
    label: 'Production JavaScript (feed frame entry, gzip)',
    unit: 'B',
    kind: 'asset',
    weight: 1,
  },
  'asset.css.total_gzip_bytes': {
    label: 'Production CSS (all, gzip)',
    unit: 'B',
    kind: 'asset',
    weight: 1,
  },
});

function round(value, digits = 3) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

// Per-item/per-call timings are rounded to 6 decimals; never let a very
// fast measurement round down to 0, which the evaluator rejects as a
// non-positive metric.
function roundPositive(value, digits = 6) {
  const rounded = round(value, digits);
  return rounded > 0 ? rounded : 10 ** -digits;
}

function median(samples) {
  const sorted = [...samples].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

function percentile(samples, fraction) {
  const sorted = [...samples].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1);
  return sorted[Math.max(0, index)];
}

function sampleTimings(run, { warmups = 5, runs = 21 } = {}) {
  for (let index = 0; index < warmups; index += 1) run();
  const samples = [];
  for (let index = 0; index < runs; index += 1) {
    const start = performance.now();
    run();
    samples.push(performance.now() - start);
  }
  return samples;
}

export function collectFeedBenchmarks({
  sizes = [30, 250, 1000],
  warmups = 5,
  runs = 21,
  rounds = 3,
} = {}) {
  const now = Date.now();
  const scenarios = [
    {
      name: 'recent',
      publishedDate: new Date(now - 24 * 60 * 60 * 1000).toISOString(),
    },
    {
      name: 'archived',
      publishedDate: new Date(now - 90 * 24 * 60 * 60 * 1000).toISOString(),
    },
  ];
  const results = [];

  for (const scenario of scenarios) {
    for (const size of sizes) {
      const items = Array.from({ length: size }, (_, index) => ({
        id: `${scenario.name}-${index}`,
        title: `Nepal government policy update ${index}`,
        content: 'A representative notice describing a government update.',
        publishedDate: scenario.publishedDate,
        author: { department: 'Ministry' },
      }));

      const runOnce = () =>
        items.forEach((item, itemIndex) =>
          normalizeFeedItem(item, 'government', itemIndex),
        );
      // Pool several rounds so a single loaded-machine spike cannot skew
      // the median; 3 rounds x 21 runs keeps the sample count at 63.
      const samples = [];
      for (let roundIndex = 0; roundIndex < rounds; roundIndex += 1) {
        samples.push(
          ...sampleTimings(runOnce, { warmups: roundIndex === 0 ? warmups : 0, runs }),
        );
      }

      const medianMs = median(samples);
      const p95Ms = percentile(samples, 0.95);
      results.push({
        scenario: scenario.name,
        size,
        medianMs: round(medianMs),
        p95Ms: round(p95Ms),
        medianMillisecondsPerItem: roundPositive(medianMs / size, 6),
      });
    }
  }

  return results;
}

function buildCalendarCells(count = 42) {
  const start = Date.UTC(2026, 10, 17);
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(start + index * 86_400_000);
    return {
      bs: `2083-08-${String(index + 1).padStart(2, '0')}`,
      ad: date.toISOString().slice(0, 10),
      isSaturday: date.getUTCDay() === 6,
      holidays: index === 10 ? ['Example Holiday'] : undefined,
    };
  });
}

export async function collectCalendarBenchmarks({
  warmups = 5,
  runs = 21,
  passes = 20,
  rounds = 3,
} = {}) {
  const calendar = await import('../src/nepali-calendar.ts');
  const cells = buildCalendarCells(42);
  const calls = cells.length * passes;

  const pooled = (runOnce) => {
    const samples = [];
    for (let roundIndex = 0; roundIndex < rounds; roundIndex += 1) {
      samples.push(
        ...sampleTimings(runOnce, { warmups: roundIndex === 0 ? warmups : 0, runs }),
      );
    }
    return samples;
  };

  const formatSamples = pooled(() => {
    for (let pass = 0; pass < passes; pass += 1) {
      for (const cell of cells) calendar.formatAdDate(cell.ad);
    }
  });
  const describeSamples = pooled(() => {
    for (let pass = 0; pass < passes; pass += 1) {
      for (const cell of cells) calendar.describeSelectedDay(cell, cells[0].ad);
    }
  });

  return {
    formatAdDateMedianMillisecondsPerCall: roundPositive(median(formatSamples) / calls, 6),
    describeSelectedDayMedianMillisecondsPerCall: roundPositive(
      median(describeSamples) / calls,
      6,
    ),
  };
}

export async function collectAssetMetrics(
  distDirectory = new URL('../dist/', import.meta.url),
) {
  const assetDirectory = new URL('assets/', distDirectory);
  const entries = await readdir(assetDirectory, { withFileTypes: true });
  const names = entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
  const javascriptFiles = names.filter((name) => name.endsWith('.js'));
  const cssFiles = names.filter((name) => name.endsWith('.css'));

  if (javascriptFiles.length === 0) {
    throw new Error('No production JavaScript assets found in dist/assets; run `npm run build` first.');
  }
  if (cssFiles.length === 0) {
    throw new Error('No production CSS assets found in dist/assets; run `npm run build` first.');
  }

  const gzipBytes = async (name) =>
    gzipSync(await readFile(new URL(name, assetDirectory))).byteLength;
  const summed = async (files) => {
    const sizes = await Promise.all(files.map(gzipBytes));
    return sizes.reduce((total, size) => total + size, 0);
  };

  const mainFile = javascriptFiles.find((name) => /^main-[^.]+\.js$/.test(name));
  const feedFrameFile = javascriptFiles.find((name) => /^feedFrame-[^.]+\.js$/.test(name));
  if (!mainFile) {
    throw new Error('Main JavaScript entry not found in dist/assets.');
  }
  if (!feedFrameFile) {
    throw new Error('Feed frame JavaScript entry not found in dist/assets.');
  }

  return {
    totalJsGzipBytes: await summed(javascriptFiles),
    mainJsGzipBytes: await gzipBytes(mainFile),
    feedFrameJsGzipBytes: await gzipBytes(feedFrameFile),
    totalCssGzipBytes: await summed(cssFiles),
  };
}

export async function collectAllMetrics(options = {}) {
  const feed = collectFeedBenchmarks(options.feed);
  const calendar = await collectCalendarBenchmarks(options.calendar);
  const assets = await collectAssetMetrics(options.distDirectory);

  const values = {};
  for (const entry of feed) {
    values[`feed.normalize.${entry.scenario}.${entry.size}.median_ms_per_item`] =
      entry.medianMillisecondsPerItem;
  }
  values['calendar.formatAdDate.median_ms_per_call'] =
    calendar.formatAdDateMedianMillisecondsPerCall;
  values['calendar.describeSelectedDay.median_ms_per_call'] =
    calendar.describeSelectedDayMedianMillisecondsPerCall;
  values['asset.js.total_gzip_bytes'] = assets.totalJsGzipBytes;
  values['asset.js.main_gzip_bytes'] = assets.mainJsGzipBytes;
  values['asset.js.feed_frame_gzip_bytes'] = assets.feedFrameJsGzipBytes;
  values['asset.css.total_gzip_bytes'] = assets.totalCssGzipBytes;

  return { values, feed, calendar, assets };
}
