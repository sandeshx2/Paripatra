import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

execFileSync('/node_modules/.bin/tsc',['--strict','--noEmit','--skipLibCheck','--target','es2022','ts_helper.ts'],{timeout:6000});
const source = readFileSync('ts_helper.ts','utf8');
assert.doesNotMatch(source, /@ts-(?:ignore|nocheck|expect-error)/);
assert.ok(source.trim().split('\n').length < 50, 'Keep the single function under 50 lines');
const { readChar } = await import('/tmp/work/ts_helper.ts');
assert.equal(readChar('🌞',true),0x1f31e);
assert.equal(readChar('abc',false),0);
assert.equal(readChar('abc'),0);
execFileSync('python3',['-c',`
import asyncio
from py_helper import fetch_cached
async def loader(): return 73
assert asyncio.run(fetch_cached(object(), 'item', loader)) == 73
`]);
