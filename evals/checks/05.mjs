import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const file = 'api/pdf-helper.mjs';
const original = readFileSync(file, 'utf8');
function run(source) {
  writeFileSync(file, source);
  const p = spawnSync(process.execPath, ['--test', '--test-reporter=tap', 'tests/pdf-stream.test.mjs'],
    { timeout: 5000, killSignal: 'SIGKILL', encoding: 'utf8' });
  assert.ifError(p.error);
  return p;
}
const ok = run(original);
assert.equal(ok.status, 0, ok.stdout.slice(-250));
assert.match(ok.stdout, /^# pass [1-9]/m, 'No passing tests');
for (const [label, mutant] of [
  ['content type', original.replace('application/pdf', 'application/octet-stream')],
  ['payload', original.replace('await pipeline(bodyStream, res)', "await pipeline(['%PDF-1.7 wrong payload'], res)")],
]) {
  const bad = run(mutant);
  assert.equal(bad.status, 1, 'Test did not reject bad ' + label);
  assert.match(bad.stdout, /^# fail [1-9]/m);
}
