import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { collectAssetMetrics, METRIC_DEFINITIONS } from '../scripts/perf-metrics.mjs';
import {
  LIMITS,
  REPORT_PATH,
  VITALS_REPORT_PATH,
  evaluatePerformance,
  readBaselineState,
  renderMarkdown,
  runPerfScore,
} from '../scripts/perf-score.mjs';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));

function makeMetrics(overrides = {}) {
  const metrics = {};
  for (const [key, definition] of Object.entries(METRIC_DEFINITIONS)) {
    metrics[key] = definition.kind === 'timing' ? 0.01 : 1000;
  }
  return { ...metrics, ...overrides };
}

test('the Web Vitals profile follows the JavaScript being scored across rebuilds', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'paripatra-assets-'));
  const dist = pathToFileURL(directory + path.sep);
  try {
    await mkdir(new URL('assets/', dist));
    await writeFile(new URL('assets/feedFrame-test.js', dist), 'frame()');
    await writeFile(new URL('assets/main-test.css', dist), 'body{}');
    for (const enabled of [false, true, false]) {
      const script = enabled ? 'dispatchEvent(new CustomEvent("paripatra:web-vital"))' : 'render()';
      await writeFile(new URL('assets/main-test.js', dist), script);
      assert.equal((await collectAssetMetrics(dist)).webVitals, enabled);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('evaluator computes geometric-mean scores and flags real regressions', () => {
  const baseline = makeMetrics();

  const equal = evaluatePerformance(baseline, makeMetrics());
  assert.equal(equal.status, 'PASS');
  assert.equal(equal.score, 100);
  assert.equal(equal.timingScore, 100);
  assert.equal(equal.failures.length, 0);

  const assetBaseline = makeMetrics({ 'asset.css.total_gzip_bytes': 5000 });
  const assetJitter = evaluatePerformance(
    assetBaseline,
    { ...assetBaseline, 'asset.css.total_gzip_bytes': 5010 },
  );
  assert.equal(assetJitter.status, 'PASS', 'tiny gzip jitter within tolerance stays green');

  const assetRegression = evaluatePerformance(
    assetBaseline,
    { ...assetBaseline, 'asset.css.total_gzip_bytes': 5600 },
  );
  assert.equal(assetRegression.status, 'FAIL');
  assert.match(assetRegression.failures.join(' '), /Production CSS .* grew by 600 B/);
  assert.ok(
    assetRegression.rows.find((row) => row.key === 'asset.css.total_gzip_bytes').verdict ===
      'FAIL',
  );

  const slowerTimings = {};
  for (const [key, definition] of Object.entries(METRIC_DEFINITIONS)) {
    if (definition.kind === 'timing') slowerTimings[key] = 0.02;
  }
  const broadSlowdown = evaluatePerformance(baseline, makeMetrics(slowerTimings));
  assert.equal(broadSlowdown.status, 'FAIL');
  assert.ok(broadSlowdown.timingScore < LIMITS.minTimingScore);
  assert.equal(broadSlowdown.score < 100, true);
  assert.match(broadSlowdown.failures.join(' '), /Timing score/);

  const catastrophic = evaluatePerformance(
    baseline,
    makeMetrics({ 'calendar.formatAdDate.median_ms_per_call': 0.1 }),
  );
  assert.equal(catastrophic.status, 'FAIL');
  assert.match(catastrophic.failures.join(' '), /10\.00x slower/);

  const watch = evaluatePerformance(
    baseline,
    makeMetrics({ 'feed.normalize.recent.30.median_ms_per_item': 0.0112 }),
  );
  assert.equal(watch.status, 'PASS');
  assert.equal(
    watch.rows.find((row) => row.key === 'feed.normalize.recent.30.median_ms_per_item')
      .verdict,
    'WATCH',
  );

  const faster = evaluatePerformance(
    baseline,
    makeMetrics({ 'asset.js.total_gzip_bytes': 800 }),
  );
  assert.equal(faster.status, 'PASS');
  assert.ok(faster.score > 100);
  assert.equal(
    faster.rows.find((row) => row.key === 'asset.js.total_gzip_bytes').verdict,
    'IMPROVED',
  );

  // Non-positive metrics must fail closed, not produce NaN/Infinity PASSes.
  for (const bad of [0, -0.01, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(
      () =>
        evaluatePerformance(
          baseline,
          makeMetrics({ 'calendar.formatAdDate.median_ms_per_call': bad }),
        ),
      /finite positive metric/,
      `current=${bad} is rejected`,
    );
    assert.throws(
      () =>
        evaluatePerformance(
          makeMetrics({ 'calendar.formatAdDate.median_ms_per_call': bad }),
          baseline,
        ),
      /finite positive metric/,
      `baseline=${bad} is rejected`,
    );
  }

  // The catastrophic threshold is strict (>5x): exactly 5x is WATCH, not FAIL.
  const exactlyFive = evaluatePerformance(
    baseline,
    makeMetrics({ 'calendar.formatAdDate.median_ms_per_call': 0.05 }),
  );
  assert.equal(
    exactlyFive.rows.find((row) => row.key === 'calendar.formatAdDate.median_ms_per_call')
      .verdict,
    'WATCH',
  );
  assert.equal(exactlyFive.status, 'PASS');

  // A >5x ratio inside the 0.001 ms noise floor must not be catastrophic.
  const noiseFloor = evaluatePerformance(
    makeMetrics({ 'calendar.formatAdDate.median_ms_per_call': 0.0001 }),
    makeMetrics({ 'calendar.formatAdDate.median_ms_per_call': 0.0009 }),
  );
  assert.equal(
    noiseFloor.rows.find((row) => row.key === 'calendar.formatAdDate.median_ms_per_call')
      .verdict,
    'WATCH',
  );

  // Asset tolerance boundary: baseline 5000 -> tolerance is the 64 B floor.
  const atTolerance = evaluatePerformance(
    assetBaseline,
    { ...assetBaseline, 'asset.css.total_gzip_bytes': 5064 },
  );
  assert.equal(atTolerance.status, 'PASS', 'growth exactly at tolerance stays green');
  const pastTolerance = evaluatePerformance(
    assetBaseline,
    { ...assetBaseline, 'asset.css.total_gzip_bytes': 5065 },
  );
  assert.equal(pastTolerance.status, 'FAIL', 'growth 1 B past tolerance fails');
});

test('markdown report embeds a parseable baseline state and readable metrics table', async () => {
  const values = makeMetrics();
  const state = {
    version: 2,
    envKey: 'test-env',
    baseline: { values, createdAt: '2026-12-16T10:00:00.000Z' },
    lastRun: {
      timestamp: '2026-12-16T10:00:00.000Z',
      values,
      previousValues: null,
      score: 100,
      status: 'PASS',
    },
    runs: [
      {
        timestamp: '2026-12-16T10:00:00.000Z',
        score: 100,
        timingScore: 100,
        status: 'PASS',
        note: '',
      },
    ],
    result: {
      ...evaluatePerformance(values, values),
      baselineUpdated: true,
    },
    notes: ['No saved baseline found; recorded the current run as the baseline.'],
  };

  const markdown = renderMarkdown(state);
  assert.match(markdown, /^# Performance score report/m);
  assert.match(markdown, /\| Metric \| Unit \| Baseline \| Previous run \| Current \| Delta vs baseline \| Verdict \|/);
  assert.match(markdown, /Current composite score \(100 = baseline, higher is better\): \*\*100\.0\*\*/);
  for (const definition of Object.values(METRIC_DEFINITIONS)) {
    assert.ok(markdown.includes(definition.label), `markdown lists ${definition.label}`);
  }
  assert.match(markdown, /PERF_UPDATE_BASELINE=1/);

  const directory = await mkdtemp(path.join(os.tmpdir(), 'perf-score-md-'));
  try {
    const file = path.join(directory, 'report.md');
    const { writeFile } = await import('node:fs/promises');
    await writeFile(file, markdown, 'utf8');
    const parsed = await readBaselineState(file);
    assert.equal(parsed.envKey, 'test-env');
    assert.deepEqual(parsed.baseline.values, values);
    assert.equal(parsed.runs.length, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('reruns compare against the saved baseline, fail regressions, and rebaseline improvements', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'perf-score-run-'));
  const file = path.join(directory, 'PERF-SCORES.md');
  const original = makeMetrics();
  let current = original;
  const collect = async () => ({ values: current });
  const envKey = 'test-env';
  let tick = 0;
  const nextNow = () => new Date(Date.UTC(2026, 11, 16, 10, 0, tick++));

  try {
    const created = await runPerfScore({ file, collect, envKey, now: nextNow() });
    assert.equal(created.created, true);
    assert.equal(created.status, 'PASS');
    assert.equal(created.score, 100);
    assert.equal(created.state.runs.length, 1);
    assert.match(created.notes.join(' '), /No saved baseline/);

    const rerun = await runPerfScore({ file, collect, envKey, now: nextNow() });
    assert.equal(rerun.created, false);
    assert.equal(rerun.status, 'PASS');
    assert.equal(rerun.score, 100);
    assert.equal(rerun.baselineUpdated, false);
    assert.equal(rerun.state.runs.length, 2);
    assert.deepEqual(rerun.state.lastRun.previousValues, original);
    const rerunMarkdown = await readFile(file, 'utf8');
    assert.match(rerunMarkdown, /\| Run \| Timestamp \|/);
    assert.match(rerunMarkdown, /\| 1 \| 2026-12-16T10:00:00\.000Z \|/);
    assert.match(rerunMarkdown, /\| 2 \| 2026-12-16T10:00:01\.000Z \|/);

    current = makeMetrics({ 'asset.js.total_gzip_bytes': 1000 + 5000 });
    const regressed = await runPerfScore({ file, collect, envKey, now: nextNow() });
    assert.equal(regressed.status, 'FAIL');
    assert.equal(regressed.baselineUpdated, false);
    assert.match(regressed.failures.join(' '), /Production JavaScript \(all, gzip\) grew by/);
    const afterFailure = await readBaselineState(file);
    assert.deepEqual(afterFailure.baseline.values, original, 'failed run keeps old baseline');

    const forced = await runPerfScore({
      file,
      collect,
      envKey,
      now: nextNow(),
      forceUpdate: true,
    });
    assert.equal(forced.status, 'PASS');
    assert.equal(forced.score, 100);
    assert.equal(forced.baselineUpdated, true);
    assert.match(forced.notes.join(' '), /Manual baseline update overrode/);
    const afterForce = await readBaselineState(file);
    assert.equal(
      afterForce.baseline.values['asset.js.total_gzip_bytes'],
      6000,
      'explicit update records the new asset baseline',
    );

    const improved = {};
    for (const [key, definition] of Object.entries(METRIC_DEFINITIONS)) {
      improved[key] =
        definition.kind === 'timing' ? 0.005 : definition.kind === 'asset' ? 500 : 1000;
    }
    current = improved;
    const faster = await runPerfScore({ file, collect, envKey, now: nextNow() });
    assert.equal(faster.status, 'PASS');
    assert.ok(faster.score >= LIMITS.autoRebaselineScore);
    assert.equal(faster.baselineUpdated, true);
    assert.match(faster.notes.join(' '), /saved it as the new baseline/);
    const afterImprovement = await readBaselineState(file);
    assert.deepEqual(afterImprovement.baseline.values, improved);

    // Going back to the old slower numbers is now a real regression.
    current = original;
    const relapsed = await runPerfScore({ file, collect, envKey, now: nextNow() });
    assert.equal(relapsed.status, 'FAIL');
    assert.equal(relapsed.baselineUpdated, false);
    assert.deepEqual((await readBaselineState(file)).baseline.values, improved);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('environment changes reset the machine-scoped baseline instead of mis-comparing', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'perf-score-env-'));
  const file = path.join(directory, 'PERF-SCORES.md');
  const collect = async () => ({ values: makeMetrics() });
  try {
    await runPerfScore({
      file,
      collect,
      envKey: 'machine-a',
      now: new Date('2026-12-16T10:00:00.000Z'),
    });
    const moved = await runPerfScore({
      file,
      collect,
      envKey: 'machine-b',
      now: new Date('2026-12-16T10:01:00.000Z'),
    });
    assert.equal(moved.created, true);
    assert.equal(moved.status, 'PASS');
    assert.match(moved.notes.join(' '), /Environment changed/);
    const state = await readBaselineState(file);
    assert.equal(state.envKey, 'machine-b');
    assert.equal(state.runs.length, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('corrupt, legacy, or incomplete saved baselines reset instead of throwing', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'perf-score-corrupt-'));
  const file = path.join(directory, 'PERF-SCORES.md');
  const collect = async () => ({ values: makeMetrics() });
  const { writeFile } = await import('node:fs/promises');
  const wrap = (state) =>
    `# Performance score report\n\n<!-- PERF_BASELINE_JSON\n${JSON.stringify(state)}\nPERF_BASELINE_JSON -->\n`;
  const validShape = {
    envKey: 'test-env',
    baseline: { values: makeMetrics(), createdAt: '2026-01-01T00:00:00.000Z' },
    lastRun: {
      timestamp: '2026-01-01T00:00:00.000Z',
      values: makeMetrics(),
      previousValues: null,
      score: 100,
      status: 'PASS',
    },
    runs: [],
    result: { status: 'PASS', score: 100, timingScore: 100, failures: [], rows: [] },
    notes: [],
  };
  const missingMetric = makeMetrics();
  delete missingMetric['calendar.formatAdDate.median_ms_per_call'];

  const cases = {
    'not json at all': 'garbage file with no embedded state\n',
    'legacy version 1': wrap({ ...validShape, version: 1 }),
    'missing metric key': wrap({
      ...validShape,
      version: 2,
      baseline: { ...validShape.baseline, values: missingMetric },
    }),
    'zero metric value': wrap({
      ...validShape,
      version: 2,
      baseline: {
        ...validShape.baseline,
        values: makeMetrics({ 'calendar.formatAdDate.median_ms_per_call': 0 }),
      },
    }),
    // Malformed history entries are dropped while the valid baseline is
    // kept, so this case must NOT reset (created stays false).
    'malformed run history': wrap({
      ...validShape,
      version: 2,
      runs: [{ timestamp: 123 }],
    }),
  };
  const keepsBaseline = new Set(['malformed run history']);

  try {
    for (const [label, content] of Object.entries(cases)) {
      await writeFile(file, content, 'utf8');
      const result = await runPerfScore({
        file,
        collect,
        envKey: 'test-env',
        now: new Date('2026-01-02T00:00:00.000Z'),
      });
      assert.equal(
        result.created,
        !keepsBaseline.has(label),
        `${label}: ${keepsBaseline.has(label) ? 'baseline kept, history sanitized' : 'fresh baseline recorded'}`,
      );
      assert.equal(result.status, 'PASS', `${label}: reset run passes`);
      assert.deepEqual(
        (await readBaselineState(file)).baseline.values,
        makeMetrics(),
        `${label}: saved baseline is rebuilt`,
      );
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('auto-rebaseline is skipped when a faster run regressed any metric', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'perf-score-guard-'));
  const file = path.join(directory, 'PERF-SCORES.md');
  const original = makeMetrics();
  let current = original;
  const collect = async () => ({ values: current });
  try {
    await runPerfScore({
      file,
      collect,
      envKey: 'test-env',
      now: new Date('2026-01-01T00:00:00.000Z'),
    });

    // Everything 2x faster except one timing metric 12% slower (WATCH).
    const mixed = makeMetrics({
      'calendar.formatAdDate.median_ms_per_call': 0.0112,
    });
    for (const [key, definition] of Object.entries(METRIC_DEFINITIONS)) {
      if (definition.kind === 'timing' && key !== 'calendar.formatAdDate.median_ms_per_call') {
        mixed[key] = 0.005;
      } else if (definition.kind === 'asset') {
        mixed[key] = 500;
      }
    }
    current = mixed;
    const result = await runPerfScore({
      file,
      collect,
      envKey: 'test-env',
      now: new Date('2026-01-02T00:00:00.000Z'),
    });
    assert.equal(result.status, 'PASS');
    assert.ok(
      result.score >= LIMITS.autoRebaselineScore,
      'aggregate score clears the rebaseline threshold',
    );
    assert.equal(result.baselineUpdated, false, 'a regressed metric blocks the ratchet');
    assert.deepEqual(
      (await readBaselineState(file)).baseline.values,
      original,
      'old baseline is kept',
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test(
  'real performance report is written to an ignored markdown baseline',
  { skip: process.env.PERF_SKIP_REAL === '1' ? 'PERF_SKIP_REAL=1' : false },
  async () => {
    const gitignore = await readFile(new URL('../.gitignore', import.meta.url), 'utf8');
    for (const file of [REPORT_PATH, VITALS_REPORT_PATH]) {
      const name = path.basename(file);
      assert.ok(gitignore.split(/\r?\n/).includes(name), `${name} is gitignored`);
      if (existsSync(path.join(projectRoot, '.git'))) {
        execFileSync('git', ['check-ignore', '--quiet', name], { cwd: projectRoot });
      }
    }

    const result = await runPerfScore();
    const { webVitals } = await collectAssetMetrics();
    assert.equal(result.file, webVitals ? VITALS_REPORT_PATH : REPORT_PATH);
    assert.notEqual(REPORT_PATH, VITALS_REPORT_PATH);
    assert.equal(
      result.status,
      'PASS',
      `current build regressed against ${path.basename(result.file)}:\n${result.failures.join('\n')}`,
    );
    assert.ok(result.score >= LIMITS.minCompositeScore);
    assert.ok(result.timingScore >= LIMITS.minTimingScore);

    const markdown = await readFile(result.file, 'utf8');
    assert.match(markdown, /^# Performance score report/m);
    assert.match(markdown, /Current composite score/);
    for (const definition of Object.values(METRIC_DEFINITIONS)) {
      assert.ok(markdown.includes(definition.label), `report includes ${definition.label}`);
    }
  },
);
