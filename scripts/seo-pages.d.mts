import type { NewsSubject } from '../src/types';

export const SITE_NAME: string;
export const DEFAULT_SITE_URL: string;
export const SITE_TAGLINE: string;
export type ReaderKey = 'home' | 'ipo' | 'loksewa' | 'tender' | 'reports' | 'statistics' | 'calendar' | NewsSubject;
export interface SeoPage {
  key: ReaderKey | 'faq' | 'map' | 'tools';
  path: string;
  priority: string;
  changefreq: string;
  title: string;
  description: string;
}
type View = Pick<SeoPage, 'title' | 'description' | 'path'>;
export type ReaderPage = View & { key: ReaderKey };
export const SEO_VIEWS: Record<ReaderKey, View>;
export const SUBJECT_VIEWS: Record<NewsSubject, View & { heading: string; sortable: true }>;
export const SEO_PAGES: SeoPage[];
export function normalizeSiteUrl(value: string | undefined | null): string;
export function absoluteUrl(siteUrl: string, path: string): string;
