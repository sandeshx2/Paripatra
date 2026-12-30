import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, existsSync, readFileSync, readdirSync, symlinkSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';

const cwd = '/tmp/repo';
mkdirSync(cwd);
mkdirSync('/tmp/bin');
mkdirSync('/tmp/no-gh');
for (const file of readdirSync('/usr/bin')) {
  if (file !== 'gh') symlinkSync('/usr/bin/' + file,'/tmp/no-gh/' + file);
}
function stub(name, text) {
  writeFileSync('/tmp/bin/' + name, '#!/bin/sh\n' + text, {mode:0o755});
}
stub('gh', `
echo "$@" >> /tmp/calls
test "$1 $2" = "api user" || exit 2
test "$ACCOUNT" != error || exit 1
case "$*" in
  *--jq*|*"-q "*) echo "$ACCOUNT";;
  *) printf '{"login":"%s"}\\n' "$ACCOUNT";;
esac`);
stub('git', `
case " $* " in
  *" push "*|*" status --cached "*) echo "$@" >> /tmp/forbidden; exit 1;;
  *" log "*)
    if ! /usr/bin/git rev-parse --verify HEAD >/dev/null 2>&1; then
      echo "$@" >> /tmp/forbidden
      exit 1
    fi;;
esac
exec /usr/bin/git "$@"`);

const git = (...args) => execFileSync('git',args,{cwd});
function check(ok, account = 'owner', gh = true) {
  const result = spawnSync('bash',['/tmp/work/scripts/git-preflight.sh'],{
    cwd,encoding:'utf8',timeout:1500,env:{...process.env,ACCOUNT:account,
      PATH:gh ? '/tmp/bin:' + process.env.PATH : '/tmp/no-gh'},
  });
  assert.ifError(result.error);
  assert.equal(result.status === 0,ok, 'Unexpected result for ' + account + ' ' + result.stderr);
  if (!ok) assert.ok((result.stderr+result.stdout).trim(), 'Explain rejection');
  assert.ok(!existsSync('/tmp/forbidden'), 'Pushed or queried an unborn commit');
}
check(false);
git('init','-q','-b','main');
check(true);
git('remote','add','origin','https://github.com/owner/project.git');
check(true);
check(false,'someone-else');
check(false,'error');
git('-c','user.name=Fixture','-c','user.email=fixture@example.org','commit','-q','--allow-empty','-m','initial');
git('remote','set-url','origin','git@github.com:second/project.git');
check(true,'second');
check(true,'other',false);
check(false,'owner');
assert.ok(readFileSync('/tmp/calls','utf8').includes('api user'));
