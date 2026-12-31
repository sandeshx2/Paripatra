import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

let server;
let StoryAccordion;
let FeedSelect;

test.before(async () => {
  server = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });
  const [storyMod, selectMod] = await Promise.all([
    server.ssrLoadModule('/src/components/StoryAccordion.tsx'),
    server.ssrLoadModule('/src/components/FeedSelect.tsx'),
  ]);
  StoryAccordion = storyMod.StoryAccordion;
  FeedSelect = selectMod.FeedSelect;
});

test.after(async () => {
  await server?.close();
});

function makeStory(overrides = {}) {
  return {
    key: 'government:story-1',
    title: 'Cabinet Policy Update',
    content: '',
    source: 'Office of the Prime Minister',
    categoryLabel: 'Gov Notice',
    badgeVariant: 'policy',
    topic: 'government',
    timeLabel: '1h ago',
    fullDate: '6 Dec 2026',
    timestamp: Date.parse('2026-12-06T11:00:00.000Z'),
    url: 'https://nepal.gov.np/updates/story-1',
    attachmentsCount: 0,
    likesCount: 0,
    ...overrides,
  };
}

test('StoryAccordion renders badge variants, open state, details, and safe external link', () => {
  const html = renderToStaticMarkup(
    React.createElement(StoryAccordion, {
      story: makeStory({
        titleEn: 'Cabinet Policy English',
        attachmentsCount: 2,
        badgeVariant: 'ipo',
        topic: 'ipo',
        categoryLabel: 'IPO · Open',
      }),
      isOpen: true,
      onToggleOpen: () => {},
    }),
  );

  assert.match(html, /<details class="story-item" open="">/);
  assert.match(html, /<article><details[^>]*><summary><div class="story-summary">/);
  assert.match(html, /<h2 class="story-headline"[^>]*>/);
  assert.match(html, /<time[^>]*dateTime="2026-12-06T11:00:00.000Z"/i);
  assert.match(html, /class="story-badge story-badge--ipo"/);
  assert.match(html, /IPO · Open/);
  assert.match(html, /English title: Cabinet Policy English/);
  assert.match(html, /2 official attachments available at the source\./);
  assert.match(html, /Published 6 Dec 2026/);
  assert.match(html, /Market update published via Office of the Prime Minister\./);
  assert.match(html, /target="_blank" rel="noreferrer"/);
});

test('StoryAccordion renders collapsed state, singular attachment, custom content, and omits Recently posted', () => {
  const html = renderToStaticMarkup(
    React.createElement(StoryAccordion, {
      story: makeStory({
        content: 'Custom circular summary text.',
        attachmentsCount: 1,
        fullDate: 'Recently posted',
        badgeVariant: 'success',
      }),
      isOpen: false,
      onToggleOpen: () => {},
    }),
  );

  assert.doesNotMatch(html, /<details class="story-item" open="">/);
  assert.match(html, /class="story-badge story-badge--success"/);
  assert.match(html, /Custom circular summary text\./);
  assert.match(html, /1 official attachment available at the source\./);
  assert.doesNotMatch(html, /Published Recently posted/);
});

test('HTML entrypoints and serverless endpoint contracts hold', async () => {
  const [indexHtml, feedFrameHtml, faqHtml, apiEndpoints] = await Promise.all([
    readFile(new URL('../index.html', import.meta.url), 'utf8'),
    readFile(new URL('../feed-frame.html', import.meta.url), 'utf8'),
    readFile(new URL('../faq.html', import.meta.url), 'utf8'),
    readdir(new URL('../api/', import.meta.url)),
  ]);

  assert.match(indexHtml, /<html[^>]*\blang="en"/);
  assert.match(indexHtml, /<div id="root"><\/div>/);
  assert.match(feedFrameHtml, /<main class="feed"[^>]*>/);
  assert.match(faqHtml, /<html[^>]*\blang="en"/);
  assert.match(faqHtml, /<main>[\s\S]*<h1>Frequently asked questions<\/h1>/);

  assert.deepEqual(apiEndpoints.sort(), ['ipo.ts', 'loksewa.ts', 'pdf.ts', 'search.ts', 'updates.ts']);
});

test('notices offer an in-site action for each PDF and retain the source link', () => {
  const html = renderToStaticMarkup(React.createElement(StoryAccordion, {
    story: makeStory({
      attachmentsCount: 3,
      pdfs: [
        { path: '/api/updates/1/attachments/a', name: 'A.pdf' },
        { path: '/api/updates/1/attachments/b', name: 'B.pdf' },
      ],
    }),
    isOpen: true,
    onToggleOpen: () => {},
  }));
  assert.match(html, /View PDF 1/);
  assert.match(html, /View PDF 2/);
  assert.match(html, /1 official attachment available at the source/);
  assert.match(html, /Read original source/);
});

test('FeedSelect displays the selected topic in a collapsed combobox', () => {
  const options = [['all', 'All'], ['tender', 'Tenders']];
  const baseHtml = renderToStaticMarkup(React.createElement(FeedSelect, {
    id: 'topic',
    options,
    value: 'all',
    onChange: () => {},
  }));
  assert.match(baseHtml, /role="combobox"/);
  assert.match(baseHtml, /aria-expanded="false"/);
  assert.match(baseHtml, />All</);
});

test('News prefetches paginated feeds on pointer and keyboard intent, leaving full subjects for selection', async () => {
  const [mainSource, selectSource] = await Promise.all([
    readFile(new URL('../src/main.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/FeedSelect.tsx', import.meta.url), 'utf8'),
  ]);

  assert.match(mainSource, /document\.hidden \|\| connection\?\.saveData/);
  assert.match(mainSource, /sliceKeys\(topic === 'ipo' \? 'ipo' : activeSort, topic\)/);
  assert.match(mainSource, /<FeedSelect\s+id="topic"\s+options=\{options\}/);
  assert.match(selectSource, /key === 'ArrowDown' \|\| key === 'ArrowUp'/);
  assert.match(selectSource, /highlightOption\(open \? .*initialHighlight, true\)/);
  assert.match(selectSource, /notifyHover .*onOptionHover\?\.\(visible\[index\]\[0\]\)/);
  assert.match(mainSource, /onOptionHover=\{onPrefetchTopic\}/);
  assert.doesNotMatch(mainSource, /onOpen=\{onPrefetchTopic &&/);
  assert.match(mainSource, /connection\?\.saveData \|\| isNewsSubject\(topic\)\) return/);
  assert.match(selectSource, /onPointerEnter=\{\(\) => onOptionHover\?\.\(key\)\}/);
  assert.match(selectSource, /onPointerMove=/);
});

test('collapsed cards distinguish embedded documents from linked PDFs', () => {
  const render = pdfs => renderToStaticMarkup(React.createElement(StoryAccordion, {
    story: makeStory({ pdfs }), isOpen: false, onToggleOpen: () => {},
  }));
  const file = { path: '/notice.pdf', name: 'Notice.pdf' };
  const card = render([{ ...file, embedded: true }, { ...file, path: '/tender.pdf' }]);
  assert.match(card.split('</summary>')[0], />Embedded PDF</);
  assert.match(card, /View embedded PDF 1/);
  assert.match(card, /View PDF 2/);
  assert.match(render([file]), />PDF available</);
  assert.doesNotMatch(render([]), /Embedded PDF|PDF available/);
});
