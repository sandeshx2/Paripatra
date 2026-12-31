import type { Plugin } from 'vite';
import config from './routes.json' with { type: 'json' };

// Clean URLs and query variants inherit the policy of the HTML they serve.
// The offline fallback has its own TTL and is never a rewrite destination.
export const htmlAssets = new Set([
  ...config.rewrites.map(rule => rule.destination).filter(path => path.endsWith('.html')),
  '/404.html',
  '/feed-frame.html',
]);

// Static assets use _headers. The Worker sets headers for dynamic responses.
export function workerAssets(): Plugin {
  const headers: string[] = [];
  const pages = new Set(htmlAssets);
  for (const {source, headers: fields} of config.headers) {
    const pattern = source.replace('(.*)', '*');
    const group = pattern.match(/\(([^)]+)\)/);
    const urls = group ? group[1].split('|').map(s => pattern.replace(group[0], s)) : [pattern];
    for (const url of urls) {
      if (url === '/api/*' || url === '/news') continue;
      headers.push(url, ...fields.map(({key, value}) => '  ' + key + ': ' + value));
      if (pages.delete(url)) headers.push('  Cache-Control: ' + config.htmlCacheControl);
    }
  }
  for (const page of pages) headers.push(page, '  Cache-Control: ' + config.htmlCacheControl);
  return {
    name: 'worker-assets',
    generateBundle() {
      this.emitFile({type: 'asset', fileName: '_headers', source: headers.join('\n') + '\n'});
    },
  };
}
