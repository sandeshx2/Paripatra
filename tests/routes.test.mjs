import assert from 'node:assert/strict';
import test from 'node:test';
import { buildNewsUrl, parseRoute } from '../src/routes.ts';

const route = (path) => parseRoute(new URL(path, 'https://example.org'));

test('news selections survive reload and history navigation', () => {
  for (const feed of ['top', 'latest']) {
    for (const topic of ['all', 'government', 'tender', 'loksewa']) {
      assert.deepEqual(route(buildNewsUrl(feed, topic)), { section: 'news', feed, topic });
    }
  }
  assert.deepEqual(route(buildNewsUrl('ipo', 'ipo')), { section: 'news', feed: 'ipo', topic: 'ipo' });
});

test('/calander opens the standalone calendar even with feed parameters', () => {
  for (const path of ['/calander', '/calander/?feed=ipo']) {
    assert.equal(route(path).section, 'calendar');
  }
});

test('reports takes precedence over feed params and older news links keep their defaults', () => {
  for (const path of ['/reports', '/reports/?feed=ipo']) {
    assert.equal(route(path).section, 'reports');
  }
  assert.equal(route('/').feed, 'top');
  assert.equal(route('/?department=Tender').feed, 'latest');
  assert.equal(route('/?feed=loksewa').feed, 'latest');
});
