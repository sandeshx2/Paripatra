import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

async function loadStoryAccordion() {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });
  try {
    const mod = await server.ssrLoadModule('/src/components/StoryAccordion.tsx');
    return { StoryAccordion: mod.StoryAccordion, close: () => server.close() };
  } catch (error) {
    await server.close();
    throw error;
  }
}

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

test('StoryAccordion renders badge variants, open state, details, and safe external link', async () => {
  const { StoryAccordion, close } = await loadStoryAccordion();
  try {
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
    assert.match(html, /class="story-badge story-badge--ipo"/);
    assert.match(html, /IPO · Open/);
    assert.match(html, /English title: Cabinet Policy English/);
    assert.match(html, /2 official attachments available at the source\./);
    assert.match(html, /Published 6 Dec 2026/);
    assert.match(html, /Market update published via Office of the Prime Minister\./);
    assert.match(html, /target="_blank" rel="noreferrer"/);
    assert.doesNotMatch(html, /save-story-btn|Save headline/);
  } finally {
    await close();
  }
});

test('StoryAccordion renders collapsed state, singular attachment, custom content, and omits Recently posted', async () => {
  const { StoryAccordion, close } = await loadStoryAccordion();
  try {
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
    assert.doesNotMatch(html, /save-story-btn|Save headline/);
  } finally {
    await close();
  }
});

test('HTML entrypoints and serverless endpoint contracts hold', async () => {
  const [indexHtml, feedFrameHtml, faqHtml, vercelEndpoints] = await Promise.all([
    readFile(new URL('../index.html', import.meta.url), 'utf8'),
    readFile(new URL('../feed-frame.html', import.meta.url), 'utf8'),
    readFile(new URL('../faq.html', import.meta.url), 'utf8'),
    readdir(new URL('../api/', import.meta.url)),
  ]);

  assert.match(indexHtml, /<html[^>]*\blang="ne"/);
  assert.match(indexHtml, /<div id="root"><\/div>/);
  assert.match(feedFrameHtml, /<main class="feed"[^>]*>/);
  assert.match(faqHtml, /<html[^>]*\blang="ne"/);
  assert.match(faqHtml, /<main>[\s\S]*<h1>Frequently asked questions<\/h1>/);

  assert.deepEqual(vercelEndpoints.sort(), ['ipo.ts', 'loksewa.ts', 'pdf.ts', 'updates.ts']);
});

test('notices offer an in-site action for each PDF and retain the source link', async () => {
  const { StoryAccordion, close } = await loadStoryAccordion();
  try {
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
    assert.doesNotMatch(html, /<dialog/);
  } finally {
    await close();
  }
});
