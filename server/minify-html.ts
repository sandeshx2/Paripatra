import { readFile } from 'node:fs/promises';
import { load } from 'cheerio';
import { minify } from 'terser';
import { transformWithEsbuild, type Plugin } from 'vite';

// Replace only parser-identified ranges. Reserializing the entire document can
// change whitespace, SVG attributes and the static reader inside <noscript>.
export async function minifyHtml(html: string): Promise<string> {
  const $ = load(html, { sourceCodeLocationInfo: true });
  const edits: { start: number; end: number; text: string }[] = [];
  for (const node of $.root().find('*').addBack().contents()) {
    if (node.type === 'comment' && node.sourceCodeLocation) {
      const { startOffset, endOffset } = node.sourceCodeLocation;
      edits.push({ start: startOffset, end: endOffset, text: '' });
    }
  }
  for (const element of $('style, script:not([src])')) {
    const location = element.sourceCodeLocation;
    if (!location?.startTag || !location.endTag) continue;
    const start = location.startTag.endOffset;
    const end = location.endTag.startOffset;
    const body = html.slice(start, end);
    const type = element.attribs.type?.toLowerCase();
    let text: string;
    if (element.name === 'style') {
      if (type && type !== 'text/css') continue;
      const result = await transformWithEsbuild(body, 'inline.css', { loader: 'css', minify: true });
      text = result.code.trim();
    } else if (type === 'application/ld+json' || type === 'application/json') {
      // JSON.parse decodes escaped angle brackets, including a possible </script>.
      text = JSON.stringify(JSON.parse(body)).replaceAll('<', '\\u003c');
    } else if (!type || type === 'text/javascript' || type === 'application/javascript') {
      text = (await minify(body, { format: { comments: false } })).code ?? body;
    } else continue;
    edits.push({ start, end, text });
  }
  for (const { start, end, text } of edits.sort((a, b) => b.start - a.start)) {
    html = html.slice(0, start) + text + html.slice(end);
  }
  return html;
}

export function minifiedHtml(): Plugin {
  return {
    name: 'minified-html',
    apply: 'build',
    transformIndexHtml: { order: 'post', handler: minifyHtml },
    async generateBundle() {
      // Public HTML bypasses transformIndexHtml. Emit it before the offline
      // shell revision is calculated so the hash covers the bytes we serve.
      for (const fileName of ['404.html', 'offline.html']) {
        const html = await readFile(new URL('../public/' + fileName, import.meta.url), 'utf8');
        this.emitFile({ type: 'asset', fileName, source: await minifyHtml(html) });
      }
    },
  };
}
