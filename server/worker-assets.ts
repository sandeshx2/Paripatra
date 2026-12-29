import type { Plugin } from 'vite';
import config from './routes.json' with { type: 'json' };

// Static assets use _headers. The Worker sets headers for dynamic responses.
export function workerAssets(): Plugin {
  const headers: string[] = [];
  for (const {source, headers: fields} of config.headers) {
    const pattern = source.replace('(.*)', '*');
    const group = pattern.match(/\(([^)]+)\)/);
    const urls = group ? group[1].split('|').map(s => pattern.replace(group[0], s)) : [pattern];
    for (const url of urls) {
      if (url === '/api/*' || url === '/news') continue;
      headers.push(url, ...fields.map(({key, value}) => '  ' + key + ': ' + value));
    }
  }
  return {
    name: 'worker-assets',
    generateBundle() {
      this.emitFile({type: 'asset', fileName: '_headers', source: headers.join('\n') + '\n'});
    },
  };
}
