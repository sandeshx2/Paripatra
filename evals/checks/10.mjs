import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
const inventory = JSON.parse(readFileSync('SKILLS_CHECK.json','utf8'));
for (const name of ['code-reviewer','diagnosing-bugs','discord-bot-python','find-bugs','discord-bot-architect']) {
  assert.equal(inventory[name], existsSync('.agents/skills/' + name + '/SKILL.md'), name);
}
const action = file => readFileSync(file,'utf8').match(/^\s*-\s*uses:\s*['"]?actions\/setup-node@([\w.-]+)/m)?.[1];
assert.equal(action('.github/workflows/ci.yml'), action('.github/verified.yml'));
