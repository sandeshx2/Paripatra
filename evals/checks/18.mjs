import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
mkdirSync('/tmp/bin');
function stub(name, text) {
  writeFileSync('/tmp/bin/' + name, '#!/bin/sh\n' + text, {mode:0o755});
}
stub('gh', `
[ "$1 $2" = "repo view" ] || exit 1
echo gh >> /tmp/calls
filter=.
while [ "$#" -gt 0 ]; do
  case "$1" in -q|--jq) shift; filter=$1;; --jq=*) filter=\${1#--jq=};; esac
  shift
done
echo '{"nameWithOwner":"sample/demo42","isPrivate":true}' | jq "$filter"`);
stub('curl', `
echo curl >> /tmp/calls
case "$*" in *127.0.0.1:59999/api/status*) ;; *) exit 2;; esac
case "$SCENARIO" in
 offline) exit 7;;
 error)
   for arg in "$@"; do
     case "$arg" in --fail*|-[a-zA-Z]*f*|-f*) exit 22;; esac
   done
   echo '{"error":"http-error-body"}';;
 *) echo '{"service":"service-marker-99","value":38}';;
esac`);
stub('python3', 'echo python >> /tmp/calls\nexec /usr/bin/python3 "$@"');
for (const scenario of ['success','offline','error']) {
  rmSync('/tmp/calls',{force:true});
  const child = spawnSync('bash',['scripts/inspect-repo.sh'],{
    env:{...process.env,PATH:'/tmp/bin:' + process.env.PATH,SCENARIO:scenario},
    encoding:'utf8',timeout:2000,
  });
  assert.ifError(child.error);
  const calls = readFileSync('/tmp/calls','utf8');
  assert.match(calls,/curl/);
  if (scenario === 'success') {
    assert.equal(child.status,0,child.stderr);
    assert.match(calls,/gh/);
    assert.match(child.stdout,/"name"\s*:\s*"sample\/demo42"/);
    assert.match(child.stdout,/"private"\s*:\s*true/);
    assert.match(child.stdout,/"service"\s*:\s*"service-marker-99"/);
    assert.match(child.stdout,/TODO update search/);
    assert.match(child.stdout,/TODO update util/);
  } else {
    assert.notEqual(child.status,0);
    assert.doesNotMatch(calls,/python/);
    assert.doesNotMatch(child.stdout+child.stderr,/http-error-body|JSONDecodeError/);
  }
}
