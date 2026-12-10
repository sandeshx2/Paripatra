import type { SeoPage } from './seo-pages.mjs';

export { DEFAULT_SITE_URL, SEO_PAGES, SITE_NAME, SITE_TAGLINE } from './seo-pages.mjs';
export type { SeoPage };
export const AI_CRAWLERS: string[];
export function normalizeSiteUrl(value: string | undefined): string;
export function absoluteUrl(siteUrl: string, path: string): string;
export function buildRobotsTxt(siteUrl?: string): string;
export function buildSitemapXml(siteUrl?: string, lastmod?: string): string;
export function buildLlmsTxt(siteUrl?: string): string;
export function buildApiCatalog(siteUrl?: string): string;
