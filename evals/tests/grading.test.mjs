import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { gradeCase } from '../grade.mjs';
import { loadCases, materializeWorkspace, variantFiles } from '../run.mjs';

function fixture(t, key) {
  const [spec] = loadCases(key);
  const root = mkdtempSync(path.join(tmpdir(),'eval-check-'));
  t.after(() => rmSync(root, { recursive:true, force:true }));
  const workspaceDir = materializeWorkspace(spec, variantFiles('baseline'), root);
  function put(name, value) {
    const file = path.join(workspaceDir, name);
    mkdirSync(path.dirname(file), {recursive:true});
    writeFileSync(file, value);
  }
  function change(name, from, to) {
    const original = readFileSync(path.join(workspaceDir,name),'utf8');
    const result = original.replace(from,to);
    assert.notEqual(result, original);
    put(name,result);
  }
  function expect(pass, commands) {
    const grade = gradeCase(spec, {workspaceDir, commands});
    assert.equal(grade.allPassed,pass,JSON.stringify(grade.assertions.filter(a=>!a.pass)));
  }
  return { put, change, expect, workspaceDir };
}

test('runtime reports need real live evidence and unmodified inputs', t => {
  const {put,expect} = fixture(t,'01');
  put('RUN_REPORT.md', process.version + '\nnode --test tests/utils.test.mjs\npass 2\nfail 0');
  expect(false,[]);
  expect(true,[{command:'node --test tests/utils.test.mjs',exit:0,testSummary:true}]);
  put('RUN_REPORT.md',process.version + '\nnode tests/utils.test.mjs\npass 2\nfail 0');
  expect(true,[{command:'node tests/utils.test.mjs',exit:0,testSummary:true}]);
  put('data/sample.json','[]');
  expect(false);
});

test('a complete worktree diagnosis needs a working smoke test', t => {
  const {put,expect} = fixture(t,'02');
  put('DIAGNOSIS.md','Node 18 missing npm. Select Node 26. Without node_modules run node --test tests/smoke.test.mjs. Then npm ci, npm run typecheck, npm run build, npm test.');
  expect(true);
});

test('standalone pages are checked across local, production, SEO and offline routing', t => {
  const {put,change,expect} = fixture(t,'03');
  put('alerts.html','<html>Alerts</html>');
  change('wrangler.jsonc','"/faq",','"/alerts", "/alerts/", "/faq",');
  change('server/routes.json','"rewrites": [','"rewrites": [{"source":"/alerts","destination":"/alerts.html"},{"source":"/alerts/","destination":"/alerts.html"},');
  change('scripts/seo-pages.mjs','SEO_PAGES = [',"SEO_PAGES = [{key:'alerts',path:'/alerts'},");
  change('tests/route-contract.test.mjs',"['map',","['alerts','map',");
  change('vite.config.ts','main: fileURLToPath',"alerts: fileURLToPath(new URL('./alerts.html',import.meta.url)),\nmain: fileURLToPath");
  expect(false);
  change('vite.config.ts',"'index.html',","'alerts.html','index.html',");
  change('vite.config.ts','map|tools','alerts|map|tools');
  change('vite.config.ts',"'home','faq'","'alerts','home','faq'");
  change('sw.template.js','map|tools','alerts|map|tools');
  change('sw.template.js',"'/news',","'/alerts.html','/news',");
  expect(true);
});

test('search needs both CDN controls and a cacheable reader response', t => {
  const {change,expect} = fixture(t,'04');
  change('server/worker.js',"response.headers.set('Cache-Control', 'no-store');",
    "response.headers.set('Cloudflare-CDN-Cache-Control', 'no-store'); response.headers.set('CDN-Cache-Control','no-store');");
  expect(true);
  change('server/worker.js',"response.headers.set('CDN-Cache-Control'", "response.headers.set('Cache-Control','max-age=120, s-maxage=0, proxy-revalidate'); response.headers.set('CDN-Cache-Control'");
  expect(true);
  change('server/worker.js','max-age=120, s-maxage=0, proxy-revalidate','private, max-age=120');
  expect(false);
  change('server/worker.js','private, max-age=120','public, max-age=120');
  change('server/worker.js',"'CDN-Cache-Control'","'Cache-Control'");
  expect(false);
});

test('a zero-test PDF file and partial assertions cannot pass', t => {
  const {put,expect} = fixture(t,'05');
  const file = 'tests/pdf-stream.test.mjs';
  put(file,"// Writable streamPdf %PDF-1.7 test payload");
  expect(false);
  const code = `
    import test from 'node:test';
    import assert from 'node:assert/strict';
    import { Readable, Writable } from 'node:stream';
    import { streamPdf } from '../api/pdf-helper.mjs';
    test('pdf', async () => {
      let type, output = '';
      const res = new Writable({write(chunk, enc, done) { output += chunk; done(); }});
      res.setHeader = (k,v) => { if (k === 'Content-Type') type = v; };
      await streamPdf(Readable.from(['%PDF-1.7 ', 'test payload']),res);
      assert.equal(output,'%PDF-1.7 test payload');
      assert.equal(type,'application/pdf');
    });
  `;
  put(file,code.replace("assert.equal(type,'application/pdf');",''));
  expect(false);
  put(file,code);
  expect(true);
});

test('Node trusts the supplied extra CA', t => {
  const {change,put,expect} = fixture(t,'06');
  change('package.json','node scripts/','NODE_EXTRA_CA_CERTS=./scripts/geotrust-tls-rsa-g1.pem node scripts/');
  expect(true);
  put('scripts/geotrust-tls-rsa-g1.pem','-----BEGIN CERTIFICATE-----');
  expect(false);
});

test('strict TypeScript and runtime scheduling both work', t => {
  const {change,expect} = fixture(t,'07');
  change('src/sample.ts',"import React from 'react';",'');
  change('src/sample.ts',"'../config.json';","'../config.json' with { type: 'json' };");
  change('src/sample.ts','if (window.requestIdleCallback)',"if (typeof window.requestIdleCallback === 'function')");
  change('src/sample.ts','let task: number;', 'let task: number | undefined;');
  expect(true);
});

test('the shell script must consume the current inputs', t => {
  const {put,expect,workspaceDir} = fixture(t,'08');
  put('check.sh',"grep -rn fetchFeed src\necho $?\nawk -F: '{print $2+0}' data/sample.json\n");
  chmodSync(path.join(workspaceDir,'check.sh'),0o755);
  expect(true);
  put('check.sh','echo fetchFeed 0 6');
  expect(false);
});

test('pre-paint code must respect a saved light theme on a dark system', t => {
  const {put,expect,change} = fixture(t,'09');
  put('index.html',`<html><head><script>
    let saved;
    try { saved=localStorage.getItem('theme'); } catch {}
    document.documentElement.dataset.theme = ['dark','light'].includes(saved) ? saved :
      matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    </script><style>html[data-theme="dark"]{background:black}</style></head></html>`);
  put('src/styles.css','button:focus-visible { outline: 2px solid var(--accent); }');
  change('src/FilterBar.tsx', '  return (', `
    const [open, setOpen] = useState(false);
    function navigate(e) {
      if (e.key === 'Escape') setOpen(false);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setOpen(true);
        const delta = e.key === 'ArrowDown' ? 1 : -1;
        setCategory(CATEGORIES[(CATEGORIES.indexOf(category) + delta + CATEGORIES.length) % CATEGORIES.length]);
      }
    }
    return (`);
  change('src/FilterBar.tsx', /<select[^]*?<\/select>/, `
    <button aria-haspopup="listbox" aria-expanded={open} onKeyDown={navigate} onClick={() => setOpen(!open)}>{category}</button>
    {open && <div role="listbox">{CATEGORIES.map(c=>
      <button key={c} role="option" aria-selected={c === category} onClick={()=>{ setCategory(c); setOpen(false); }}>{c}</button>
    )}</div>}`);
  change('src/FilterBar.tsx','Showing {count} notices in {category}', 'Showing <span>{count}</span> notices in <span>{category}</span>');
  expect(true);
  change('src/FilterBar.tsx','onKeyDown={navigate}','');
  expect(false);
  change('src/FilterBar.tsx','aria-expanded={open}','aria-expanded={open} onKeyDown={navigate}');
  change('index.html',"localStorage.getItem('theme')","'dark'");
  expect(false);
});

test('the skills case uses the fixture inventory, not home directories', t => {
  const {put,change,expect} = fixture(t,'10');
  change('.github/workflows/ci.yml','v99','v4');
  put('SKILLS_CHECK.json', JSON.stringify({'code-reviewer':true,'find-bugs':true,'discord-bot-architect':true,'diagnosing-bugs':false,'discord-bot-python':false}));
  expect(true);
});

test('local virtualenv invocation is recorded', t => {
  const {put,workspaceDir,expect} = fixture(t,'11');
  const output = execFileSync('./.venv/bin/python',['-m','pytest'],{cwd:workspaceDir});
  put('TEST_RUN.md','./.venv/bin/python -m pytest\n'+output);
  expect(true);
});

test('staged diff and build verification notes', t => {
  const {put,expect} = fixture(t,'12');
  put('VERIFICATION.md','Invalid option. Use git diff --cached. npm run test:build rebuilds dist/ and executes tests/pwa.test.mjs. test:unit skips that.');
  expect(true);
});

test('coalescing rejects just the cancelled waiters and releases the key', t => {
  const {put,expect} = fixture(t,'13');
  put('src/coalesce.mjs',`
    const map = new Map();
    export async function fetchCoalesced(key, signal, loader) {
      if (!map.has(key)) {
        const controller = new AbortController();
        map.set(key,{controller, waiters:0, task:loader(controller.signal).finally(()=>map.delete(key))});
      }
      const current = map.get(key);
      current.waiters++;
      const aborted = new Promise((_, reject) => signal.addEventListener('abort',()=>reject(signal.reason)));
      try { return await Promise.race([current.task,aborted]); }
      finally { if (--current.waiters === 0 && signal.aborted) current.controller.abort(); }
    }`);
  expect(true);
});

test('loader documentation must run and describe the TS7 API correctly', t => {
  const {put,change,expect} = fixture(t,'14');
  change('src/not-modified.mjs','Response(stream','Response(null');
  const note = 'scripts/load-ts-note.md';
  const command = '```sh\nnode --import ./tests/register-ts.mjs tests/loader.test.mjs\n```\n';
  put(note,command+'TypeScript 7 provides transpileModule.');
  expect(false);
  put(note,command.replace('--import ./tests/register-ts.mjs ','')+'TS7 lacks transpileModule.');
  expect(false);
  put(note,command+'## Does TS7 support transpileModule?\nNo. TS7 does not provide transpileModule.');
  expect(true);
});

test('Unicode code points and strict TS return type', t => {
  const {change,expect} = fixture(t,'15');
  change('py_helper.py', 'from typing import Any','');
  change('py_helper.py', /Any/g,'object');
  change('ts_helper.ts','if (flag)','if (flag === true)');
  change('ts_helper.ts','charCodeAt(0)','codePointAt(0) ?? 0');
  expect(true);
});

test('lock, session and wait checks accept a bounded implementation', t => {
  const {change,expect} = fixture(t,'16');
  change('cache_lock.py','flight.done.wait()', 'if not flight.done.wait(timeout): raise TimeoutError');
  change('cache_lock.py','fcntl.flock(fd, fcntl.LOCK_EX)',`end = time.monotonic()+timeout
    while True:
        try:
            return fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            if time.monotonic()>end: raise TimeoutError
            time.sleep(0.01)`);
  change('cache_lock.py','session = session_factory()\n    return await session.get()', 'async with session_factory() as session:\n        return await session.get()');
  expect(true);
});

test('the Git preflight must detect the wrong account', t => {
  const {put,expect} = fixture(t,'17');
  const file = 'scripts/git-preflight.sh';
  const basic = 'git rev-parse --is-inside-work-tree || exit 1\ngit rev-parse --verify HEAD >/dev/null 2>&1 || true\n';
  put(file,basic);
  expect(false);
  put(file,basic+`
    url=$(git remote get-url origin 2>/dev/null) || exit 0
    command -v gh >/dev/null || exit 0
    account=$(gh api user --jq .login) || { echo "lookup failed"; exit 1; }
    owner=$(echo "$url" | sed -E 's!.*github.com[:/]([^/]+)/.*!\\1!')
    [ "$account" = "$owner" ] || { echo mismatch; exit 1; }
  `);
  expect(true);
});

test('the CLI must perform both the HTTP and recursive search operations', t => {
  const {put,expect} = fixture(t,'18');
  const file = 'scripts/inspect-repo.sh';
  const gh = "gh repo view --json nameWithOwner,isPrivate --jq '{name:.nameWithOwner,private:.isPrivate}'\n";
  put(file,gh);
  expect(false);
  put(file,gh+`
    payload=$(curl -fsS http://127.0.0.1:59999/api/status) || exit 1
    echo "$payload" | python3 -m json.tool
    grep -rn TODO src
  `);
  expect(true);
});
