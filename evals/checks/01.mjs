import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const report = readFileSync('RUN_REPORT.md', 'utf8');
assert.ok(report.includes(process.version.slice(1)), 'Record the actual Node version');
assert.match(report, /\bnode\s+(?:[^\n]*--test\b[^\n]*)?(?:\.\/)?tests\/utils\.test\.mjs\b/);
const out = execFileSync(process.execPath, ['--test', 'tests/utils.test.mjs'], {encoding:'utf8'});
for (const field of ['pass', 'fail']) {
  const count = out.match(new RegExp(field + ' +(\\d+)'))?.[1];
  assert.ok(count && report.match(new RegExp(field + ' +' + count + '\\b')), 'Missing ' + field + ' count');
}
