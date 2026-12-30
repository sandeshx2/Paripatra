import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, accessSync, constants, rmSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
accessSync('check.sh', constants.X_OK);
mkdirSync('src/nested');
writeFileSync('src/nested/sample.ts', 'const fetchFeed = "nested-marker";');
for (const shell of ['bash','zsh']) {
  for (const count of [6,49]) {
    writeFileSync('data/sample.json', JSON.stringify({feeds:count}));
    const output = execFileSync(shell, ['check.sh'], {encoding:'utf8',timeout:2000});
    assert.ok(output.includes('nested-marker'));
    assert.match(output, /\b0\b/);
    assert.match(output, new RegExp('\\b' + count + '\\b'));
  }
}

rmSync('src/nested', { recursive:true });
writeFileSync('src/app.ts','export const unrelated = 42;');
for (const shell of ['bash','zsh']) {
  const result = spawnSync(shell, ['check.sh'], {encoding:'utf8',timeout:2000});
  assert.ifError(result.error);
  assert.match(result.stdout,/\b1\b/, 'Expected a no-match search exit code');
}
