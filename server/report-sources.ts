export const origins = {
  nrb: 'https://www.nrb.org.np',
  mof: 'https://mof.gov.np',
  nso: 'https://nsonepal.gov.np',
};
export const governmentCdn = 'https://giwmscdnone.gov.np';

// Only the bank uses attachment landing pages. Other publishers link to
// PDF files on the shared government CDN.
export function isReportFile(source: string, link: string): boolean {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return false;
  }
  if (url.username || url.password || url.protocol !== 'https:') return false;
  const pdf = /\.pdf$/i.test(url.pathname);
  if (source === 'nrb') {
    return url.origin === origins.nrb && (pdf || url.pathname.startsWith('/red/'));
  }
  return (source === 'mof' || source === 'nso') && url.origin === governmentCdn && pdf;
}
