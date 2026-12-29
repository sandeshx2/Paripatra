import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { globSync } from 'node:fs';

const buildTests = [
  'tests/performance-practices.test.mjs',
  'tests/pwa.test.mjs',
  'tests/seo-agents.test.mjs',
  'tests/worker-cache.test.mjs',
];
const perf = 'tests/performance-baseline.test.mjs';
const unitTests = globSync('*.test.mjs', { cwd: 'tests' })
  .map(name => `tests/${name}`)
  .filter(file => !buildTests.includes(file) && file !== perf);

async function run(...args) {
  const child = spawn(process.execPath, ['--test', ...args], { stdio: 'inherit' });
  const [code] = await once(child, 'exit');
  if (code !== 0) process.exitCode = 1;
}

async function testBuild() {
  const { build } = await import('vite');
  await build();
  await run(...buildTests);
}

switch (process.argv[2]) {
  case 'unit':
    await run(...unitTests);
    break;
  case 'build':
    await testBuild();
    break;
  default:
    // Only the artifact tests need dist. Keep the timed benchmark isolated.
    await Promise.all([
      run('--test-skip-pattern=real performance report', ...unitTests, perf),
      testBuild(),
    ]);
    if (!process.exitCode && process.env.PERF_SKIP_REAL !== '1') {
      await run('--test-name-pattern=real performance report', perf);
    }
}
