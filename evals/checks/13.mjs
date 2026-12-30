import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fetchCoalesced } from '/tmp/work/src/coalesce.mjs';
execFileSync(process.execPath, ['--test','tests/coalesce.test.mjs'], {timeout:2500,killSignal:'SIGKILL'});
let calls = 0;
const loader = async () => ++calls;
const get = key => fetchCoalesced(key, new AbortController().signal, loader);
assert.deepEqual(await Promise.all([get('a'),get('b'),get('a')]), [1,2,1]);
assert.equal(await get('a'), 3);
