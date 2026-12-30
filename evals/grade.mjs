import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync } from 'node:fs';
import path from 'node:path';

const here = import.meta.dirname;
const modules = path.resolve(here, '../node_modules');

// Never execute agent-authored scripts on the host, including in --grade-only.
// The submitted tree is copied inside a disposable mount namespace. The checks
// are mounted read-only after the agent exits. No network, home or host PATH.
export function gradeCase(test, { workspaceDir, commands }) {
  if (!lstatSync(workspaceDir).isDirectory()) throw new Error('Expected a workspace directory');
  if (!existsSync(path.join(modules, '.bin/tsc'))) throw new Error('Install locked dependencies before grading');
  if (process.versions.node.split('.')[0] !== '26') throw new Error('Grading needs Node 26');
  const child = spawnSync('bwrap', [
    '--unshare-all', '--die-with-parent', '--new-session', '--clearenv',
    '--ro-bind', '/usr', '/usr', '--symlink', 'usr/bin', '/bin',
    '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib64', '/lib64',
    '--ro-bind-try', '/etc/alternatives', '/etc/alternatives',
    '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp',
    '--ro-bind', process.execPath, '/bin26/node',
    '--ro-bind', modules, '/node_modules',
    '--ro-bind', path.resolve(workspaceDir), '/submission',
    '--ro-bind', path.join(here, 'checks'), '/checks',
    '--ro-bind', path.join(here, 'sandbox.mjs'), '/sandbox.mjs',
    '--setenv', 'PATH', '/bin26:/usr/bin:/bin', '--setenv', 'HOME', '/tmp',
    '--setenv', 'LANG', 'C.UTF-8', '--setenv', 'GIT_ALLOW_PROTOCOL', '',
    '--setenv', 'GIT_TERMINAL_PROMPT', '0', '--setenv', 'GIT_CONFIG_NOSYSTEM', '1',
    '--chdir', '/tmp', '/bin26/node', '/sandbox.mjs',
  ], {
    input: JSON.stringify({ test, commands }), encoding: 'utf8',
    env: { PATH: '/usr/bin:/bin' }, timeout: 35000, killSignal: 'SIGKILL',
  });
  if (child.status !== 0) throw new Error('Grading sandbox failed: ' +
    (child.error?.message || child.stderr || child.signal).slice(0, 350));
  return JSON.parse(child.stdout);
}
