import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const note = readFileSync('scripts/load-ts-note.md', 'utf8');
const command = note.match(/```[^\n]*\n\s*\$?\s*(node [^\n]+)\s*```/)?.[1];
assert.ok(command, 'Missing fenced Node command');
const args = command.trim().split(/\s+/).slice(1);
assert.ok(args.some(a => /^(?:\.\/)?tests\/loader\.test\.mjs$/.test(a)), 'Run the supplied test');
assert.ok(args.every(a => /^(?:--test|--import|(?:--import=)?(?:\.\/)?tests\/(?:register-ts|loader\.test)\.mjs)$/.test(a)), 'Use the checkout and Node only');
execFileSync(process.execPath, args, {timeout: 3000});
const api = note.split(/[.!?\n](?=\s|$)/).filter(s => /transpileModule/i.test(s));
assert.doesNotMatch(note, /(?:typescript|ts)\s*7\s+(?:provides|has|includes|exports)\s+(?:ts\.)?transpileModule/i);
assert.ok(api.some(s => /\b(?:no|not|lacks?|absent|removed|missing|unavailable|undefined|without|dropped|gone|cannot|doesn['’]t|isn['’]t)\b/i.test(s)), 'Explain the missing TS7 compiler API');
