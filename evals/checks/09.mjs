import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { buildSync } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { load } from 'cheerio';

const html = readFileSync('index.html','utf8');
const $ = load(html);
const init = $('head script:not([src])').first().text();
assert.ok(init && !/<link[^>]+stylesheet/i.test(html.slice(0, html.indexOf(init))));
for (const [saved, systemDark, dark] of [
  ['light',true,false], ['dark',false,true], [null,true,true], ['invalid',false,false],
  ['invalid',true,true], [undefined,true,true],
]) {
  const root = { dataset:{}, style:{},
    setAttribute(name,value) { if (name === 'data-theme') this.dataset.theme = value; },
    classList:{ add(name) { this[name] = true; }, toggle(name, on) { this[name] = on; } } };
  const context = { document:{documentElement:root}, localStorage:{getItem() {
    if (saved === undefined) throw new Error('Storage unavailable');
    return saved;
  }}, matchMedia:()=>({matches:systemDark}) };
  context.window = context;
  runInNewContext(init,context,{timeout:200});
  assert.equal(root.dataset.theme === 'dark' || !!root.classList.dark, dark);
}
buildSync({ entryPoints:['src/FilterBar.tsx'], bundle:true, packages:'external', jsx:'automatic', format:'esm', outfile:'render.mjs' });
const { FilterBar } = await import('/tmp/work/render.mjs');
const view = load(renderToStaticMarkup(createElement(FilterBar, {count:173})));
assert.equal(view('select').length,0);
assert.equal(view('button[aria-haspopup="listbox"][aria-expanded="false"]').length,1);
const count = view('span').filter((_, element) => view(element).text().trim() === '173');
assert.ok(count.length && count.parent().find('span').toArray().some(el => view(el).text().trim() === 'All'),
  'Isolate the count and category in the same summary');
// SSR sees a closed button. Check the compiled component for keyboard and
// option support without claiming to exercise browser events or real focus.
const component = readFileSync('render.mjs', 'utf8');
for (const token of ['onKeyDown', 'ArrowDown', 'ArrowUp', 'Escape', 'aria-selected', 'Loksewa', 'Tenders', 'IPO']) {
  assert.ok(component.includes(token), 'Missing listbox support for ' + token);
}
assert.match(component, /\brole:\s*"option"/);
assert.match(component, /\brole:\s*"listbox"/);
