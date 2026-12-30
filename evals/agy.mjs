import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

// Keep the host's authentication context, but do not pass arbitrary tokens,
// shell startup overrides or the harness's already-corrected Node PATH.
export function agentEnv(agentPath) {
  const env = { PATH: agentPath, GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: '' };
  for (const key of ['HOME', 'USER', 'LOGNAME', 'LANG', 'SHELL', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return env;
}

export function parseStream(stdout, model) {
  const events = stdout.trim().split('\n').map(line => JSON.parse(line));
  const init = events.find(e => e.event === 'init')?.init;
  const result = events.findLast(e => e.event === 'result')?.result;
  if (!init || init.model !== model) throw new Error('Missing or unexpected agy model');
  if (!result || !/^(success|ok|completed|done)$/i.test(result.status) || !result.response?.trim()) {
    throw new Error(`Missing or unsuccessful agy result (${result?.status ?? 'incomplete'})`);
  }
  const commands = [];
  for (const { step_update: step } of events) {
    if (step?.state !== 'DONE' || step.tool_name !== 'run_command') continue;
    const output = step.tool_info?.output ?? '';
    const match = output.match(/^Command exited with code (-?\d+)\./m);
    commands.push({
      command: step.tool_info?.parameters?.CommandLine ?? '',
      exit: match ? Number(match[1]) : null,
      // Keep evidence of a test run, never infer runtime mistakes from a version probe.
      testSummary: /(?:\bpass\s+[1-9]\d*\b|\b[1-9]\d* passed\b)/i.test(output)
        && !/(?:\bfail\s+[1-9]\d*\b|\b[1-9]\d* failed\b)/i.test(output),
    });
  }
  return { responseText: result.response, commands, turns: result.num_turns, model: init.model };
}

export function runAgy(prompt, cwd, config) {
  const { agyCommand, model, effort, timeoutSeconds, agentPath } = config;
  const executable = agyCommand.includes('/') ? path.resolve(agyCommand)
    : process.env.PATH.split(':').map(dir => path.join(dir, agyCommand)).find(file => existsSync(file));
  if (!executable) throw new Error('agy executable missing');
  const args = ['--no-server', '--sandbox', '--mode', 'auto', '--output-format', 'stream-json',
    '--model', model, '--effort', effort, '--print-timeout', timeoutSeconds + 's', '--print=' + prompt];
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      cwd, env: agentEnv(agentPath), detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '', stderr = '', problem;
    function stop(reason) {
      if (problem) return;
      problem = reason;
      if (child.pid) {
        try { process.kill(-child.pid, 'SIGKILL'); } catch (error) {
          if (error.code !== 'ESRCH') reject(error);
        }
      }
    }
    const timer = setTimeout(() => stop('agy timed out'), (timeoutSeconds + 10) * 1000);
    child.stdout.setEncoding('utf8').on('data', data => {
      stdout += data;
      if (stdout.length > 8_000_000) stop('agy output too large');
    });
    child.stderr.setEncoding('utf8').on('data', data => { stderr = (stderr + data).slice(-1024); });
    child.on('error', reject);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (problem || code !== 0) {
        const reason = /authenticat|login/i.test(stderr) ? 'authentication required'
          : /quota|rate limit/i.test(stderr) ? 'quota or rate limit' : 'no valid completion';
        reject(new Error(problem ?? `agy exit ${signal ?? code} (${reason})`));
        return;
      }
      try { resolve(parseStream(stdout, model)); }
      catch (error) { reject(error instanceof SyntaxError ? new Error('Malformed agy event stream') : error); }
    });
  });
}
