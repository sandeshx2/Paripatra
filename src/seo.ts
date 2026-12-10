import {
  DEFAULT_SITE_URL,
  SEO_PAGES,
  SITE_NAME,
  normalizeSiteUrl,
} from '../scripts/seo-pages.mjs';
import type { PrimaryFeed, TopicFilter } from './types';

// Runtime SEO: keeps <title>, meta description, canonical and robots in sync
// with the active feed view for JS-rendering clients. Crawlers that do not
// execute JavaScript see the home metadata in index.html plus the <noscript>
// section links.

export { SITE_NAME };

const envSiteUrl = normalizeSiteUrl(import.meta.env?.VITE_SITE_URL as string | undefined);

export const SITE_BASE = envSiteUrl || DEFAULT_SITE_URL;

type LandingKey = 'home' | 'latest' | 'ipo' | 'loksewa' | 'tender' | 'government' | 'saved';

const sharedViews = Object.fromEntries(
  SEO_PAGES.map((page) => [
    page.key,
    { title: page.title, description: page.description, path: page.path },
  ]),
) as Record<'home' | 'ipo' | 'loksewa' | 'tender', { title: string; description: string; path: string }>;

const VIEW_SEO: Record<LandingKey, { title: string; description: string; path: string }> = {
  ...sharedViews,
  latest: {
    title: 'Latest Nepal Government Notices & Headlines — Paripatra',
    description:
      'Chronological wire of the newest Nepal government notices from nepal.gov.np, Loksewa Aayog announcements, tender notices and Sharesansar IPO/FPO headlines.',
    path: '/',
  },
  government: {
    title: 'Nepal Government Policy Updates & Notices — Paripatra',
    description:
      'Official policy updates, circulars and directives from Singha Durbar ministries and nepal.gov.np, including NRB directives and cabinet decisions.',
    path: '/',
  },
  saved: {
    title: 'Saved headlines — Paripatra',
    description: 'Your bookmarked Nepal government notices, Loksewa vacancies and IPO headlines.',
    path: '/?feed=saved',
  },
};

function resolveLanding(feed: PrimaryFeed, topic: TopicFilter): LandingKey {
  if (feed === 'saved') return 'saved';
  if (feed === 'ipo' || topic === 'ipo') return 'ipo';
  if (topic === 'loksewa') return 'loksewa';
  if (topic === 'tender') return 'tender';
  if (topic === 'government') return 'government';
  return feed === 'latest' ? 'latest' : 'home';
}

function upsertMeta(selector: string, attr: 'name' | 'property', key: string, content: string) {
  let el = document.head.querySelector<HTMLMetaElement>(selector);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

export function applyViewSeo(feed: PrimaryFeed, topic: TopicFilter): void {
  const landing = resolveLanding(feed, topic);
  const view = VIEW_SEO[landing] ?? VIEW_SEO.home;
  const isSaved = landing === 'saved';
  const canonical = `${SITE_BASE}${view.path}`;

  document.title = view.title;
  upsertMeta('meta[name="description"]', 'name', 'description', view.description);
  upsertMeta(
    'meta[name="robots"]',
    'name',
    'robots',
    isSaved
      ? 'noindex, nofollow'
      : 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1',
  );
  upsertMeta('meta[property="og:title"]', 'property', 'og:title', view.title);
  upsertMeta('meta[property="og:description"]', 'property', 'og:description', view.description);
  upsertMeta('meta[property="og:url"]', 'property', 'og:url', canonical);
  upsertMeta('meta[name="twitter:title"]', 'name', 'twitter:title', view.title);
  upsertMeta('meta[name="twitter:description"]', 'name', 'twitter:description', view.description);

  let canonicalEl = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!canonicalEl) {
    canonicalEl = document.createElement('link');
    canonicalEl.setAttribute('rel', 'canonical');
    document.head.appendChild(canonicalEl);
  }
  canonicalEl.setAttribute('href', canonical);
}
