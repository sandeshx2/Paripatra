#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import config from './config.json' with { type: 'json' };
import { runAgy } from './agy.mjs';
import { gradeCase } from './grade.mjs';

const here = import.meta.dirname;
const repo = path.dirname(here);
const read = file => readFileSync(file, 'utf8');
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const components = {
  agents: 'AGENTS.md',
  skill: '.agents/skills/paripatra-dev/SKILL.md',
  preflight: 'scripts/preflight.sh',
};
const safeName = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;
function inside(root, file) {
  const target = path.resolve(root, file);
  if (!target.startsWith(root + '/')) throw new Error('Invalid path: ' + file);
  return target;
}

export function loadCases(selection) {
  const dir = path.join(here, 'cases');
  const tests = readdirSync(dir).filter(file => file.endsWith('.json')).sort().map(file => {
    const test = JSON.parse(read(path.join(dir, file)));
    if (!safeName.test(test.id) || file !== test.id + '.json' || !test.prompt || !test.assertions?.length) {
      throw new Error('Invalid case: ' + file);
    }
    for (const name of test.copyFromRepo ?? []) test.fixtureFiles[name] = read(inside(repo, name));
    if (test.requiredTestCommand) new RegExp(test.requiredTestCommand);
    for (const a of test.assertions) {
      if (!['file_contains', 'file_not_contains', 'file_exists', 'check', 'command_succeeds'].includes(a.type)) {
        throw new Error('Unknown assertion in ' + file);
      }
      if (a.regex || a.stdoutRegex) new RegExp(a.pattern ?? a.stdoutRegex, a.flags);
      if (a.type === 'check' && (!/^\d\d$/.test(a.name) || !existsSync(path.join(here, 'checks', a.name + '.mjs')))) {
        throw new Error('Missing check for ' + file);
      }
    }
    return test;
  });
  if (selection == null) return tests;
  return [...new Set(selection.split(',').map(key => {
    const matches = tests.filter(t => key.trim() && t.id.startsWith(key.trim()));
    if (matches.length !== 1) throw new Error('Unknown or ambiguous case: ' + key);
    return matches[0];
  }))];
}

export function variantFiles(name) {
  if (!Object.hasOwn(config.variants, name)) throw new Error('Unknown variant: ' + name);
  const parts = config.variants[name];
  const files = {};
  for (const [part, file] of Object.entries(components)) {
    if (parts.includes(part)) files[file] = read(path.join(repo, file));
  }
  const prefix = read(path.join(here, 'variants', parts.includes('prompt') ? 'candidate' : 'baseline', 'system-prompt.md')).trim();
  return { files, prefix };
}

export function materializeWorkspace(test, variant, root) {
  if (!safeName.test(test.id)) throw new Error('Invalid case name');
  const ws = inside(root, test.id);
  mkdirSync(ws);
  for (const [file, value] of Object.entries({ ...test.fixtureFiles, ...variant.files })) {
    const target = inside(ws, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, value);
    if (file === components.preflight) chmodSync(target, 0o755);
    else if (test.fileModes?.[file]) chmodSync(target, test.fileModes[file]);
  }
  return ws;
}

export function buildPrompt(test, variant) {
  return [variant.prefix,
    'Work only in the current disposable checkout. Inspect local instructions, skills and helpers if present. Use installed runtimes. Do not install packages, access external services, or push. Verify locally and summarize.',
    test.prompt].join('\n\n');
}

export function summarize(results) {
  const scored = results.filter(row => !row.error);
  const sum = key => scored.reduce((n, row) => n + row[key], 0);
  const fullyPassed = scored.filter(row => row.allPassed).length;
  const percent = (n, d) => d ? +(100 * n / d).toFixed(1) : null;
  return { totalCases: scored.length, errors: results.length - scored.length, fullyPassed,
    passRate: percent(fullyPassed, scored.length), assertionScore: percent(sum('passed'), sum('total')) };
}

function markdown(report) {
  const lines = ['# Paripatra evaluation', '', report.runner + ' · ' + report.timestamp, '',
    '| Variant | Passed / scored | Assertion score | Runner errors |', '|---|---:|---:|---:|'];
  for (const [name, s] of Object.entries(report.summary)) {
    lines.push(`| ${name} | ${s.fullyPassed} / ${s.totalCases} | ${s.assertionScore == null ? '—' : s.assertionScore + '%'} | ${s.errors} |`);
  }
  lines.push('', '| Trial | Variant | Case | Result | Details |', '|---|---|---|---|---|');
  for (const row of report.cases) {
    const reason = row.error ?? row.assertions.filter(a => !a.pass).map(a => a.label + ' — ' + a.detail).join(' • ');
    const result = row.error ? 'ERROR' : (row.allPassed ? 'PASS ' : 'FAIL ') + row.passed + '/' + row.total;
    lines.push(`| ${row.trial} | ${row.variant} | ${row.id} | ${result} | ${reason.replace(/[\r\n|]/g, ' ').slice(0, 500)} |`);
  }
  return lines.join('\n') + '\n';
}

async function main() {
  const string = { type: 'string' }, boolean = { type: 'boolean' };
  const { values: args } = parseArgs({ options: {
    variant: string, runner: string, cases: string, out: string, repeat: string, concurrency: string,
    replay: string, 'keep-temp': boolean, 'dry-run': boolean, 'grade-only': string,
  } });
  const names = [...new Set((args.variant ?? 'baseline').split(','))];
  const variants = new Map(names.map(name => [name, variantFiles(name)]));
  const tests = loadCases(args.cases);
  const repeat = Number(args.repeat ?? 1);
  const concurrency = Number(args.concurrency ?? config.concurrency);
  const external = args['grade-only'];
  const dry = args['dry-run'];
  const replay = args.replay;
  if (replay != null && (!replay || dry || external)) throw new Error('Use --replay as a standalone input mode');
  if (args.runner != null && args.runner !== 'agy') throw new Error('Only --runner agy is supported');
  if (![repeat, concurrency].every(n => Number.isSafeInteger(n) && n > 0)) throw new Error('Expected positive counts');
  if (external != null && (!external || dry || repeat !== 1 || names.length !== 1)) throw new Error('Use one variant and one trial for --grade-only');
  const runner = dry ? 'dry-run-fixture' : external ? 'external-files' : replay ? 'agy-replay' : 'agy';
  const stamp = args.out ?? runner + '-' + Date.now();
  if (!safeName.test(stamp)) throw new Error('Invalid output name');
  // Check that a working offline sandbox exists before consuming a subscription.
  for (const test of tests) {
    for (const check of test.assertions.filter(a => a.type === 'check')) {
      execFileSync(process.execPath, ['--check', path.join(here, 'checks', check.name + '.mjs')]);
    }
  }
  const probe = gradeCase({
    id: 'probe', fixtureFiles: {},
    assertions: [{ type: 'command_succeeds', command:
      'for tool in node git bash zsh jq python3 awk grep; do command -v "$tool" || exit 1; done' }],
  }, { workspaceDir: path.join(here, 'variants/baseline') });
  if (!probe.allPassed) throw new Error('Missing grading utilities. See evals/README.md.');
  const jobs = [];
  for (let trial = 1; trial <= repeat; trial++) {
    for (const test of tests) {
      // Rotate order on successive trials to reduce time and quota confounds.
      for (let i = 0; i < names.length; i++) jobs.push({ test, trial, variant: names[(i + trial - 1) % names.length] });
    }
  }
  const checks = readdirSync(path.join(here, 'checks')).sort().map(f => read(path.join(here, 'checks', f)));
  const suiteHash = digest([tests, checks, read(path.join(repo, 'package-lock.json')), ...['grade.mjs','sandbox.mjs','agy.mjs','run.mjs'].map(f => read(path.join(here, f)))]);
  const root = external || replay ? path.resolve(external || replay) : mkdtempSync(path.join(tmpdir(), 'paripatra-eval-'));
  const results = [];
  let next = 0;
  async function worker() {
    while (next < jobs.length) {
      const index = next++;
      const { test, variant, trial } = jobs[index];
      const inputs = variants.get(variant);
      const prompt = buildPrompt(test, inputs);
      const meta = { id: test.id, trial, variant, promptHash: digest(prompt), variantHash: digest(inputs),
        fixtureHash: digest([test.fixtureFiles, test.fileModes]), sourceIds: test.sourceIds };
      const start = Date.now();
      try {
        const job = external ? root : path.join(root, String(index + 1));
        if (!external && !replay) mkdirSync(job);
        const ws = external ? inside(root, test.id) : replay ? path.join(job, 'project') : materializeWorkspace({ ...test, id: 'project' }, inputs, job);
        let trace = {};
        if (replay) {
          trace = JSON.parse(read(path.join(job, 'trace.json')));
          if (trace.id !== test.id || trace.trial !== trial || trace.variant !== variant ||
              trace.prompt !== prompt || trace.variantHash !== meta.variantHash || trace.model !== config.model ||
              trace.fixtureHash !== meta.fixtureHash || trace.effort !== config.effort ||
              trace.agentPath !== config.agentPath || !Array.isArray(trace.commands)) {
            throw new Error('Saved input mismatch. Use the original cases, variants, ordering and trial count.');
          }
        }
        if (runner === 'agy') {
          trace = await runAgy(prompt, ws, config);
          trace.durationMs = Date.now() - start;
          if (args['keep-temp']) {
            writeFileSync(path.join(job, 'trace.json'), JSON.stringify({ ...meta, prompt, effort: config.effort, agentPath: config.agentPath, ...trace }, null, 2), { mode: 0o600, flag: 'wx' });
          }
        }
        const grade = gradeCase(test, { workspaceDir: ws, commands: trace.commands });
        results[index] = { ...meta, ...grade, durationMs: trace.durationMs ?? Date.now() - start, turns: trace.turns,
          commands: trace.commands?.map(({ command, exit, testSummary }) => ({ commandHash: digest(command), exit, testSummary })),
          exit127: trace.commands?.filter(c => c.exit === 127).length };
      } catch (error) {
        results[index] = { ...meta, error: error.message, durationMs: Date.now() - start };
      }
      const row = results[index];
      console.log(trial, variant, test.id, row.error ?? (row.allPassed ? 'PASS' : 'FAIL'));
    }
  }
  try {
    await Promise.all(Array.from({length: Math.min(concurrency, jobs.length)}, worker));
    const summary = Object.fromEntries(names.map(name => [name, summarize(results.filter(r => r.variant === name))]));
    const report = { version: 2, timestamp: new Date().toISOString(), runner, suiteHash, node: process.version,
      model: runner === 'agy' || replay ? config.model : undefined, effort: config.effort, agentPath: config.agentPath,
      repeat, concurrency, summary, cases: results };
    const dir = path.join(here, 'results');
    mkdirSync(dir, { recursive: true });
    const base = path.join(dir, stamp);
    writeFileSync(base + '.json', JSON.stringify(report, null, 2) + '\n');
    writeFileSync(base + '.md', markdown(report));
    console.log(summary, base + '.md');
    if (results.some(r => r.error)) process.exitCode = 2;
    else if (dry ? results.some(r => r.allPassed) : results.some(r => !r.allPassed)) process.exitCode = 1;
  } finally {
    if (!external && !replay && !args['keep-temp']) rmSync(root, { recursive: true, force: true });
    else if (!external && !replay) console.log('Private workspaces:', root);
  }
}

if (import.meta.main) main().catch(error => { console.error(error.message); process.exitCode = 2; });
