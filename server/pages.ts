import type { Plugin } from 'vite';
import config from './routes.json' with { type: 'json' };

// Pages applies _headers to static responses only. Functions handle their own.
export function pagesAssets(): Plugin {
  const paths = new Set(['/api/*', '/', '/offline.html', '/faq.html', '/tools.html', '/feed-frame.html']);
  for (const rule of config.rewrites) {
    // Pages serves clean HTML paths directly. Only aliases and query routes need code.
    if (rule.source + '.html' !== rule.destination) paths.add(rule.source);
  }
  const headers: string[] = [];
  for (const {source, headers: fields} of config.headers) {
    const pattern = source.replace('(.*)', '*');
    const group = pattern.match(/\(([^)]+)\)/);
    const urls = group ? group[1].split('|').map(s => pattern.replace(group[0], s)) : [pattern];
    for (const url of urls) {
      if (paths.has(url)) continue;
      headers.push(url, ...fields.map(({key, value}) => '  ' + key + ': ' + value));
    }
  }
  return {
    name: 'pages-assets',
    generateBundle() {
      this.emitFile({type: 'asset', fileName: '_headers', source: headers.join('\n') + '\n'});
      this.emitFile({type: 'asset', fileName: '_routes.json', source: JSON.stringify({
        version: 1, include: [...paths], exclude: [],
      })});
    },
  };
}
