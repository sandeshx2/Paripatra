export const SITE_NAME: string;
export const DEFAULT_SITE_URL: string;
export const SITE_TAGLINE: string;
export interface SeoPage {
  key: 'home' | 'ipo' | 'loksewa' | 'tender' | 'reports' | 'calendar' | 'faq';
  path: string;
  priority: string;
  changefreq: string;
  title: string;
  description: string;
  keywords: string;
}
export const SEO_VIEWS: Record<Exclude<SeoPage['key'], 'faq'>, Pick<SeoPage, 'title' | 'description' | 'path'>>;
export const SEO_PAGES: SeoPage[];
export function normalizeSiteUrl(value: string | undefined | null): string;
export function absoluteUrl(siteUrl: string, path: string): string;
