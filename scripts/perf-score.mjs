import { readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { collectAllMetrics, METRIC_DEFINITIONS } from './perf-metrics.mjs';

export const REPORT_PATH = fileURLToPath(new URL('../PERF-SCORES.md', import.meta.url));
export const VITALS_REPORT_PATH = fileURLToPath(new URL('../PERF-SCORES.vitals.md', import.meta.url));
const BASELINE_COMMENT = /<!-- PERF_BASELINE_JSON\n([\s\S]*?)\nPERF_BASELINE_JSON -->/;
const HISTORY_LIMIT = 20;

export const LIMITS = Object.freeze({
  // Composite and timing-only geometric-mean scores use 100 = baseline.
  minCompositeScore: 80,
  minTimingScore: 80,
  // Catch a single catastrophic hot-path regression even when averaged out.
  maxTimingMultiplier: 5,
  timingNoiseFloorMilliseconds: 0.001,
  // Asset bytes are deterministic; flag real growth, not tiny gzip jitter.
  assetMaxRelativeGrowth: 0.005,
  assetMinToleranceBytes: 64,
  // A clearly faster run can become the new baseline; smaller gains stay
  // measured against the original baseline so regressions remain visible.
  autoRebaselineScore: 105,
});

export function getEnvironmentKey() {
  const cpu = os.cpus()?.[0]?.model?.replace(/\s+/g, ' ').trim() || 'unknown CPU';
  return `${os.platform()}-${os.arch()} | Node ${process.versions.node} | ${cpu}`;
}

function isValidMetricValues(values) {
  if (!values || typeof values !== 'object') return false;
  return Object.keys(METRIC_DEFINITIONS).every(
    (key) => Number.isFinite(values[key]) && values[key] > 0,
  );
}

function assertMetricShape(values, label) {
  for (const key of Object.keys(METRIC_DEFINITIONS)) {
    const value = values?.[key];
    // Positivity matters, not just finiteness: ratios and Math.log below
    // turn a 0/negative metric into NaN/Infinity scores that silently PASS.
    if (!Number.isFinite(value) || value <= 0) {
      throw new Error(`${label} is missing a finite positive metric "${key}".`);
    }
  }
}

function formatValue(value, unit) {
  if (unit === 'B') return Math.round(value).toLocaleString('en-US');
  const digits = value < 0.01 ? 6 : value < 1 ? 5 : value < 10 ? 3 : 2;
  return value.toFixed(digits);
}

function isImproved(definition, current, baseline) {
  if (definition.kind === 'asset') return current < baseline;
  return current <= baseline * 0.95;
}

export function evaluatePerformance(baselineValues, currentValues) {
  assertMetricShape(baselineValues, 'Baseline');
  assertMetricShape(currentValues, 'Current');

  const failures = [];
  const rows = [];
  let compositeLog = 0;
  let compositeWeight = 0;
  let timingLog = 0;
  let timingWeight = 0;

  for (const [key, definition] of Object.entries(METRIC_DEFINITIONS)) {
    const baseline = baselineValues[key];
    const current = currentValues[key];
    const ratio = current / baseline;
    const deltaPct = (ratio - 1) * 100;
    const weight = definition.weight ?? 1;

    compositeLog += weight * Math.log(baseline / current);
    compositeWeight += weight;
    if (definition.kind === 'timing') {
      timingLog += weight * Math.log(baseline / current);
      timingWeight += weight;
    }

    let verdict = 'PASS';
    if (definition.kind === 'asset') {
      const tolerance = Math.max(
        LIMITS.assetMinToleranceBytes,
        Math.ceil(baseline * LIMITS.assetMaxRelativeGrowth),
      );
      if (current > baseline + tolerance) {
        verdict = 'FAIL';
        failures.push(
          `${definition.label} grew by ${(current - baseline).toLocaleString('en-US')} B ` +
            `(${deltaPct.toFixed(2)}%) beyond the +${tolerance} B tolerance.`,
        );
      } else if (isImproved(definition, current, baseline)) {
        verdict = 'IMPROVED';
      }
    } else if (
      current > baseline * LIMITS.maxTimingMultiplier &&
      current - baseline > LIMITS.timingNoiseFloorMilliseconds
    ) {
      verdict = 'FAIL';
      failures.push(
        `${definition.label} is ${ratio.toFixed(2)}x slower than baseline ` +
          `(${formatValue(current, definition.unit)} vs ${formatValue(baseline, definition.unit)} ${definition.unit}).`,
      );
    } else if (isImproved(definition, current, baseline)) {
      verdict = 'IMPROVED';
    } else if (deltaPct >= 10) {
      verdict = 'WATCH';
    }

    rows.push({
      key,
      label: definition.label,
      unit: definition.unit,
      kind: definition.kind,
      baseline,
      current,
      deltaPct,
      verdict,
    });
  }

  const score = compositeWeight > 0 ? 100 * Math.exp(compositeLog / compositeWeight) : 0;
  const timingScore = timingWeight > 0 ? 100 * Math.exp(timingLog / timingWeight) : 0;

  if (!Number.isFinite(score) || !Number.isFinite(timingScore)) {
    throw new Error('Performance evaluation produced a non-finite score.');
  }

  if (timingScore < LIMITS.minTimingScore) {
    // Score is a geometric mean, so score S corresponds to a
    // (100 / S - 1) slowdown ratio (80 -> 25%, not 20%).
    const equivalentSlowdownPct = Math.round((100 / LIMITS.minTimingScore - 1) * 100);
    failures.push(
      `Timing score ${timingScore.toFixed(1)} is below the minimum ${LIMITS.minTimingScore} ` +
        `(more than ${equivalentSlowdownPct}% aggregate slowdown).`,
    );
  }
  if (score < LIMITS.minCompositeScore) {
    failures.push(
      `Composite score ${score.toFixed(1)} is below the minimum ${LIMITS.minCompositeScore}.`,
    );
  }

  return {
    status: failures.length === 0 ? 'PASS' : 'FAIL',
    score,
    timingScore,
    failures,
    rows,
  };
}

function formatDelta(deltaPct) {
  const sign = deltaPct > 0 ? '+' : '';
  return `${sign}${deltaPct.toFixed(2)}%`;
}

function renderRow(row, previousValues) {
  const previous = previousValues?.[row.key];
  const previousText =
    Number.isFinite(previous) && previous > 0 ? formatValue(previous, row.unit) : '—';
  return (
    `| ${row.label} | ${row.unit} | ${formatValue(row.baseline, row.unit)} | ` +
    `${previousText} | ` +
    `${formatValue(row.current, row.unit)} | ${formatDelta(row.deltaPct)} | ${row.verdict} |`
  );
}

export function renderMarkdown(state) {
  const { envKey, baseline, lastRun, runs, result, notes } = state;
  const lines = [
    '# Performance score report',
    '',
    '> Written automatically by the test suite and `npm run perf:score`. This file is',
    '> gitignored and stores the machine-scoped baseline used to catch regressions on rerun.',
    '',
    `- Environment: \`${envKey}\``,
    `- Generated: ${lastRun.timestamp}`,
    `- Status: **${result.status}**`,
    `- Current composite score (100 = baseline, higher is better): **${result.score.toFixed(1)}**`,
    `- Timing score (100 = baseline): **${result.timingScore.toFixed(1)}**`,
    `- Baseline recorded: ${baseline.createdAt}`,
    `- Baseline updated this run: ${result.baselineUpdated ? 'yes' : 'no'}`,
    '',
  ];

  if (notes.length > 0) {
    lines.push('## Notes', '');
    for (const note of notes) lines.push(`- ${note}`);
    lines.push('');
  }

  if (result.failures.length > 0) {
    lines.push('## Regressions', '');
    for (const failure of result.failures) lines.push(`- ${failure}`);
    lines.push('');
  }

  lines.push(
    '## Metrics',
    '',
    'Lower is better for every metric below. Timing rows are median elapsed time in',
    'milliseconds over samples after warm-up; asset rows are gzip sizes from the production build.',
    '',
    '| Metric | Unit | Baseline | Previous run | Current | Delta vs baseline | Verdict |',
    '| --- | ---: | ---: | ---: | ---: | ---: | --- |',
    ...result.rows.map((row) => renderRow(row, lastRun.previousValues)),
    '',
    '## Run history',
    '',
    '| Run | Timestamp | Composite score | Timing score | Status | Note |',
    '| ---: | --- | ---: | ---: | --- | --- |',
    ...runs.map(
      (run, index) =>
        `| ${index + 1} | ${run.timestamp} | ${run.score.toFixed(1)} | ` +
        `${run.timingScore.toFixed(1)} | ${run.status} | ${run.note || ''} |`,
    ),
    '',
    '## Updating the baseline',
    '',
    'Reruns compare against the saved baseline and fail on an asset-budget regression,',
    'a >5x single-metric timing regression, or <80 composite/timing score. If an',
    'intentional change moves the baseline, run `PERF_UPDATE_BASELINE=1 npm run perf:score`',
    'and review the recorded numbers before committing.',
    '',
    '<!-- PERF_BASELINE_JSON',
    JSON.stringify(state, null, 2),
    'PERF_BASELINE_JSON -->',
    '',
  );
  return lines.join('\n');
}

export async function readBaselineState(file) {
  let source;
  try {
    source = await readFile(file, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
  const match = source.match(BASELINE_COMMENT);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[1]);
    // A stale/corrupt report (legacy version, metric added/renamed without a
    // version bump, malformed history) must reset cleanly to a fresh
    // baseline, not crash the next run inside evaluatePerformance/rendering.
    if (
      parsed?.version !== 2 ||
      typeof parsed.envKey !== 'string' ||
      !parsed.envKey ||
      typeof parsed.baseline?.createdAt !== 'string' ||
      !isValidMetricValues(parsed.baseline?.values)
    ) {
      return null;
    }
    if (Array.isArray(parsed.runs)) {
      parsed.runs = parsed.runs.filter(
        (run) =>
          run &&
          typeof run.timestamp === 'string' &&
          Number.isFinite(run.score) &&
          Number.isFinite(run.timingScore) &&
          typeof run.status === 'string',
      );
    } else {
      parsed.runs = [];
    }
    if (parsed.lastRun && !isValidMetricValues(parsed.lastRun.values)) {
      parsed.lastRun = { ...parsed.lastRun, values: null, previousValues: null };
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function runPerfScore({
  file,
  collect = collectAllMetrics,
  envKey = getEnvironmentKey(),
  now = new Date(),
  forceUpdate = false,
} = {}) {
  const collected = await collect();
  file ??= collected.assets?.webVitals ? VITALS_REPORT_PATH : REPORT_PATH;
  const currentValues = collected.values;
  assertMetricShape(currentValues, 'Collected');

  const timestamp = now.toISOString();
  const existing = await readBaselineState(file);
  const notes = [];

  let baselineValues;
  let baselineCreatedAt;
  let previousValues = null;
  let runs = [];
  let result;
  let baselineUpdated = false;
  let created = false;

  if (!existing || existing.envKey !== envKey) {
    if (existing && existing.envKey !== envKey) {
      notes.push(`Environment changed; baseline reset for ${envKey}.`);
    } else {
      notes.push('No saved baseline found; recorded the current run as the baseline.');
    }
    baselineValues = currentValues;
    baselineCreatedAt = timestamp;
    const evaluation = evaluatePerformance(baselineValues, currentValues);
    result = { ...evaluation, baselineUpdated: true };
    baselineUpdated = true;
    created = true;
  } else {
    baselineValues = existing.baseline.values;
    baselineCreatedAt = existing.baseline.createdAt;
    previousValues = isValidMetricValues(existing.lastRun?.values)
      ? existing.lastRun.values
      : null;
    runs = Array.isArray(existing.runs) ? existing.runs : [];

    const evaluation = evaluatePerformance(baselineValues, currentValues);
    result = { ...evaluation, baselineUpdated: false };

    // Only ratchet the baseline when the faster run did not regress any
    // individual metric; otherwise keep the old baseline so the regression
    // stays visible on later reruns.
    const shouldAutoRebaseline =
      evaluation.status === 'PASS' &&
      evaluation.score >= LIMITS.autoRebaselineScore &&
      evaluation.rows.every((row) => row.verdict !== 'WATCH' && row.current <= row.baseline);

    if (forceUpdate) {
      if (evaluation.status === 'FAIL') {
        notes.push(`Manual baseline update overrode: ${evaluation.failures.join(' ')}`);
      } else {
        notes.push('Manual baseline update recorded the current metrics.');
      }
      baselineValues = currentValues;
      baselineCreatedAt = timestamp;
      const resetEvaluation = evaluatePerformance(baselineValues, currentValues);
      result = { ...resetEvaluation, baselineUpdated: true };
      baselineUpdated = true;
    } else if (shouldAutoRebaseline) {
      notes.push(
        `Current run scored ${evaluation.score.toFixed(1)} (>=${LIMITS.autoRebaselineScore}); ` +
          'saved it as the new baseline.',
      );
      baselineValues = currentValues;
      baselineCreatedAt = timestamp;
      // Keep the triggering score in the header/history, but point the
      // rendered rows at the new baseline so the table matches the saved
      // baseline values instead of the superseded ones.
      result = {
        ...evaluation,
        baselineUpdated: true,
        rows: evaluation.rows.map((row) => ({
          ...row,
          baseline: currentValues[row.key],
          deltaPct: 0,
          verdict: 'PASS',
        })),
      };
      baselineUpdated = true;
    }
  }

  const historyEntry = {
    timestamp,
    score: result.score,
    timingScore: result.timingScore,
    status: result.status,
    note:
      notes[notes.length - 1] ||
      (result.failures.length ? `${result.failures.length} regression(s)` : ''),
  };
  runs = [...runs, historyEntry].slice(-HISTORY_LIMIT);

  const state = {
    version: 2,
    envKey,
    baseline: { values: baselineValues, createdAt: baselineCreatedAt },
    lastRun: {
      timestamp,
      values: currentValues,
      previousValues,
      score: result.score,
      status: result.status,
    },
    runs,
    result,
    notes,
  };

  await writeFile(file, renderMarkdown(state), 'utf8');

  return {
    file,
    ...result,
    baselineUpdated,
    created,
    notes,
    state,
  };
}

async function main() {
  const forceUpdate =
    process.env.PERF_UPDATE_BASELINE === '1' || process.argv.includes('--update');
  const result = await runPerfScore({ forceUpdate });
  console.log(
    `Performance score: ${result.score.toFixed(1)} (timing ${result.timingScore.toFixed(1)}) — ${result.status}`,
  );
  for (const note of result.notes) console.log(`Note: ${note}`);
  for (const failure of result.failures) console.error(`Regression: ${failure}`);
  console.log(`Report: ${result.file}`);
  if (result.status === 'FAIL') process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main();
}
