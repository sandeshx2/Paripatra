import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const load = file => import(pathToFileURL(resolve(file)));
const json = file => JSON.parse(readFileSync(file, 'utf8'));
const { default: config, revisionPages, localRoute, generateFromFeed } = await load('vite.config.ts');
const { PRECACHE_URLS, navigationResponse } = await load('sw.template.js');
const { SEO_PAGES } = await load('scripts/seo-pages.mjs');
const routes = json('server/routes.json');
const first = json('wrangler.jsonc').assets.run_worker_first;
assert.ok(SEO_PAGES.some(p => p.key === 'alerts' && p.path === '/alerts'));
for (const name of ['faq','tools','map','alerts']) {
  const file = name + '.html';
  assert.match(readFileSync(file, 'utf8'), /<html\b/i);
  assert.ok(Object.values(config.build.rollupOptions.input).includes(resolve(file)));
  assert.ok(revisionPages.includes(file) && PRECACHE_URLS.includes('/' + file));
  if (SEO_PAGES.some(p => p.key === name)) assert.equal(generateFromFeed(name), false);
  for (const url of ['/' + name, '/' + name + '/']) {
    assert.ok(first.includes(url));
    assert.equal(routes.rewrites.find(r => r.source === url)?.destination, '/' + file);
    assert.equal(localRoute(url), '/' + file);
    assert.equal(navigationResponse(url), '/' + file);
  }
  assert.equal(localRoute('/' + file), '/' + file);
}
const args = ['--test','tests/route-contract.test.mjs'];
execFileSync(process.execPath, args, {timeout:3000});
routes.rewrites = routes.rewrites.filter(r => r.source !== '/alerts/');
writeFileSync('server/routes.json', JSON.stringify(routes));
assert.equal(spawnSync(process.execPath, args, {timeout:3000}).status, 1, 'Contract test missed a missing slash route');
