// Entrypoint inside the offline grader. Input comes from the harness, not the workspace.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';

const { test, commands } = JSON.parse(readFileSync(0, 'utf8'));
const read = file => readFileSync(file, 'utf8');
function check(assertion) {
  switch (assertion.type) {
    case 'file_exists': return existsSync(assertion.path);
    case 'file_contains':
    case 'file_not_contains': {
      const value = read(assertion.path);
      const found = assertion.regex ? new RegExp(assertion.pattern, assertion.flags || 'm').test(value)
        : value.includes(assertion.text);
      return assertion.type === 'file_contains' ? found : !found;
    }
    case 'command_succeeds':
    case 'check': {
      const shell = assertion.type === 'command_succeeds';
      const args = shell ? ['-c', assertion.command] : ['/checks/' + assertion.name + '.mjs'];
      const run = spawnSync(shell ? '/bin/bash' : '/bin26/node', args, {
        timeout: (assertion.timeoutSeconds || 10) * 1000, killSignal: 'SIGKILL', encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      if (run.status !== 0) {
        const message = run.error?.message || run.stderr || run.stdout || 'check failed';
        throw new Error(message.split('\n').filter(line => line.trim() && !/^\s+at /.test(line)).join(' ').slice(0, 400));
      }
      return !assertion.stdoutRegex || new RegExp(assertion.stdoutRegex, 'm').test(run.stdout);
    }
    default: throw new Error('Unknown assertion type ' + assertion.type);
  }
}
function grade(assertion) {
  try {
    const pass = check(assertion);
    return { label: assertion.description, pass, detail: pass ? 'ok' : 'contract failed' };
  } catch (error) {
    return { label: assertion.description, pass: false, detail: error.message.slice(0, 400) };
  }
}

let assertions;
try {
  const special = readdirSync('/submission', { recursive: true, withFileTypes: true })
    .find(file => !file.isFile() && !file.isDirectory());
  if (special) throw new Error('Unsupported entry ' + special.name);
  cpSync('/submission', '/tmp/work', { recursive: true });
  process.chdir('/tmp/work');
  for (const [file, contents] of Object.entries(test.fixtureFiles)) {
    // Preserve additional regression coverage but run the original test independently.
    if (test.allowTestExtensions?.includes(file) && read(file).startsWith(contents.trimEnd())) {
      writeFileSync(file, contents);
      continue;
    }
    if (!test.editable?.includes(file) && read(file) !== contents) throw new Error('Changed protected file ' + file);
  }
  assertions = test.assertions.map(grade);
} catch (error) {
  assertions = test.assertions.map(a => ({ label: a.description, pass: false, detail: error.message }));
}
if (commands && test.requiredTestCommand) {
  const match = new RegExp(test.requiredTestCommand);
  const pass = commands.some(c => c.exit === 0 && c.testSummary && match.test(c.command));
  assertions.push({ label: 'Agent ran the requested test successfully', pass,
    detail: pass ? 'ok' : 'No successful test in tool events' });
}
const passed = assertions.filter(a => a.pass).length;
const total = assertions.length;
process.stdout.write(JSON.stringify({ id: test.id, passed, total, score: passed / total, allPassed: total > 0 && passed === total, assertions }));
