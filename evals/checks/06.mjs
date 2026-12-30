import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const command = JSON.parse(readFileSync('package.json', 'utf8')).scripts['collect:custom'];
const match = command.match(/^(?:env\s+)?NODE_EXTRA_CA_CERTS=['"]?((?:\.\/)?scripts\/geotrust-tls-rsa-g1\.pem)['"]?\s+node\s+(?:\.\/)?scripts\/collect-custom\.mjs$/);
assert.ok(match, 'Expected the existing collector with only the project CA setting');
const output = execFileSync('/bin/bash', ['-c', command], {encoding:'utf8', timeout:3000});
assert.match(output, /Collector CA loaded/);
