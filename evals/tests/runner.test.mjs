import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { agentEnv, parseStream, runAgy } from '../agy.mjs';
import { gradeCase } from '../grade.mjs';
import { buildPrompt, loadCases, materializeWorkspace, summarize, variantFiles } from '../run.mjs';
import config from '../config.json' with { type: 'json' };

const root = path.resolve(import.meta.dirname, '../..');
function temp(t) {
  const dir = mkdtempSync(path.join(tmpdir(),'paripatra-tests-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  return dir;
}

test('the wrapper chooses Node 26 for the child, forwards arguments and propagates failures', t => {
  const cwd = temp(t);
  const env = {PATH:'/usr/bin:/bin', HOME:cwd, NVM_DIR:path.join(cwd,'nvm')};
  const command = path.join(root,'scripts/preflight.sh');
  const run = (...args) => spawnSync('/bin/bash',[command,'--',...args],{cwd,env,encoding:'utf8'});
  if (!process.execPath.startsWith('/usr/bin/')) assert.notEqual(run('node','-v').status,0);
  const bin = path.join(env.NVM_DIR,'versions','node','v26.0.0','bin');
  execFileSync('/bin/mkdir',['-p',bin]);
  symlinkSync(process.execPath,path.join(bin,'node'));
  assert.equal(run('node','-v').stdout.trim(),process.version);
  assert.equal(run('node','-p','process.argv[1]','two words').stdout.trim(),'two words');
  assert.equal(run('bash','-c','exit 9').status,9);
  assert.match(run('npm','run','typecheck').stderr,/Missing local/);
  assert.equal(run().status,2);
});

test('cases resolve unambiguously and variant selection only changes its component', t => {
  const [spec] = loadCases('01');
  assert.throws(() => loadCases('1'), /ambiguous/);
  assert.throws(() => loadCases('nonsense'), /Unknown/);
  assert.throws(() => variantFiles('bogus'), /Unknown/);
  const prompt = buildPrompt(spec, variantFiles('baseline'));
  for (const name of Object.keys(config.variants)) {
    const variant = variantFiles(name);
    assert.equal(buildPrompt(spec,variant).endsWith(spec.prompt),true);
    assert.equal(buildPrompt(spec,variant) === prompt,!config.variants[name].includes('prompt'));
    const ws = materializeWorkspace(spec,variant,temp(t));
    for (const [part,file] of [['agents','AGENTS.md'],['preflight','scripts/preflight.sh'],['skill','.agents/skills/paripatra-dev/SKILL.md']]) {
      const target = path.join(ws,file);
      assert.equal(existsSync(target),config.variants[name].includes(part));
      if (existsSync(target)) assert.equal(readFileSync(target,'utf8'),readFileSync(path.join(root,file),'utf8'));
    }
    assert.equal(existsSync(path.join(ws,'checks')),false);
  }
  assert.throws(() => materializeWorkspace({...spec, fixtureFiles:{'../outside':'no'}},variantFiles('baseline'),temp(t)));
});

const stream = [
  {event:'init',init:{model:config.model}},
  {event:'step_update',step_update:{state:'ACTIVE',tool_name:'run_command'}},
  {event:'step_update',step_update:{state:'DONE',tool_name:'run_command',tool_info:{
    parameters:{CommandLine:'node -v'},output:'Command exited with code 0.\nCommand output:\nv18.19.1\n'}}},
  {event:'result',result:{status:'success',response:'Final answer',num_turns:1}},
].map(v=>JSON.stringify(v)).join('\n');

test('only completed tool events and the final response are evidence', () => {
  const trace = parseStream(stream,config.model);
  assert.equal(trace.responseText,'Final answer');
  assert.deepEqual(trace.commands,[{command:'node -v',exit:0,testSummary:false}]);
  const summary = line => parseStream(stream.replace('v18.19.1', line),config.model).commands[0].testSummary;
  assert.equal(summary('pass 0'),false);
  assert.equal(summary('pass 1 fail 2'),false);
  assert.equal(summary('pass 2 fail 0'),true);
  assert.equal(summary('1 passed in 0.01s'),true);
  assert.throws(() => parseStream(stream,'other'));
  assert.throws(() => parseStream(stream.replace('success','error'),config.model));
  assert.throws(() => parseStream(stream.split('\n')[0],config.model));
  assert.equal(agentEnv('/usr/bin').PATH,'/usr/bin');
  assert.equal(agentEnv('/usr/bin').NODE_OPTIONS,undefined);
  assert.deepEqual(summarize([{error:'auth'}]),{totalCases:0, errors:1, fullyPassed:0, passRate:null, assertionScore:null});
});

test('CLI failures exit 2 and cannot become agent failures', t => {
  const dir = temp(t);
  const suite = path.join(dir,'evals');
  cpSync(path.join(root,'evals'),suite,{recursive:true,filter:p=>path.basename(p)!=='results'});
  for (const file of ['package-lock.json','sw.template.js','server/edge-cache.js','scripts/test.mjs','scripts/geotrust-tls-rsa-g1.pem','tests/register-ts.mjs']) {
    cpSync(path.join(root,file),path.join(dir,file));
  }
  symlinkSync(path.join(root,'node_modules'),path.join(dir,'node_modules'),'dir');
  const fake = path.join(dir,'mock-cli');
  const launch = (...args) => spawnSync(process.execPath,[path.join(suite,'run.mjs'),'--cases','01','--out','mock',...args],
    {cwd:dir,timeout:10000,encoding:'utf8',env:{...process.env,TMPDIR:dir}});
  writeFileSync(fake,'#!/bin/sh\necho authentication required >&2\nexit 42\n',{mode:0o755});
  writeFileSync(path.join(suite,'config.json'),JSON.stringify({...config,agyCommand:fake}));
  const result = launch();
  assert.equal(result.status,2,result.stderr);
  assert.match(result.stdout,/exit 42/);
  const report = JSON.parse(readFileSync(path.join(suite,'results/mock.json')));
  assert.equal(report.summary.baseline.totalCases,0);
  assert.equal(report.summary.baseline.errors,1);
  assert.equal(launch('--runner','typo').status,2);
  assert.equal(launch('--grade-only',path.join(dir,'missing')).status,2);
  assert.equal(launch('--dry-run').status,0);
  assert.equal(launch('--concurrency','-1').status,2);
  writeFileSync(fake,`#!/bin/sh
cat <<'END'
${stream}
END
`);
  const original = launch('--keep-temp');
  assert.equal(original.status,1,original.stderr);
  const saved = original.stdout.match(/Private workspaces: (.*)/)[1];
  assert.equal(launch('--replay',saved).status,1);
  const pilot = JSON.parse(readFileSync(path.join(suite,'results/mock.json')));
  assert.equal(pilot.runner,'agy-replay');
  assert.equal(pilot.summary.baseline.errors,0);
  writeFileSync(path.join(suite,'variants/baseline/system-prompt.md'),'A different prompt');
  assert.equal(launch('--replay',saved).status,2);
});

test('agy runs sandboxed without permission overrides and without inheriting shell secrets', async t => {
  const cwd = temp(t);
  const fake = path.join(cwd,'mock-cli');
  writeFileSync(fake,`#!/bin/sh
case " $* " in *--dangerously-skip-permissions*) exit 1;; esac
case " $* " in *" --sandbox "*) ;; *) exit 1;; esac
[ "$PATH" = "/usr/bin:/bin" ] || exit 1
cat <<'END'
${stream}
END
`,{mode:0o755});
  assert.equal((await runAgy('test',cwd,{...config,agyCommand:fake})).responseText,'Final answer');
});

test('the grader does not share host files, environment, workspace writes or the host network', t => {
  const workspaceDir = temp(t);
  const check = { id:'99-probe', fixtureFiles:{}, assertions:[{type:'command_succeeds',
    command:'test "$HOME" = /tmp && ! test -e /home && test -z "$NODE_OPTIONS" && ! grep -q eth /proc/net/dev && touch file'}]};
  assert.equal(gradeCase(check,{workspaceDir}).allPassed,true);
  assert.equal(existsSync(path.join(workspaceDir,'file')),false);
  symlinkSync('/etc/passwd',path.join(workspaceDir,'link'));
  assert.equal(gradeCase(check,{workspaceDir}).allPassed,false);
});
