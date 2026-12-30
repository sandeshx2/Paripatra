// Accept document paths only. Neither the host nor redirects are user-controlled.
export function documentUrl(file) {
  if (/^\/api\/updates\/[\da-f-]{36}\/attachments\/[\da-f-]{36}$/i.test(file)) {
    return 'https://nepal.gov.np' + file;
  }
  if (/^\/site_uploads\/(?:[\w-]+\/)+[\w .()-]+\.pdf$/i.test(file)) {
    return 'https://psc.gov.np' + encodeURI(file);
  }
  return null;
}

// Require a canonical HTTPS media URL. The proxy also checks snapshot membership.
export function isNoticeDocument(value) {
  return typeof value === 'string' &&
    /^https:\/\/giwmscdnone\.gov\.np\/media\/[^?#]+\.pdf(?:\?[^#]*)?$/i.test(value) &&
    new URL(value).href === value;
}
