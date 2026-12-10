import { fetchOfficialFeed } from '../server/proxy.js';
import type { VercelRequest, VercelResponse } from '../server/vercel.js';

export default async function handler(request: VercelRequest, response: VercelResponse): Promise<void> {
  try {
    const result = await fetchOfficialFeed('loksewa', new URL(request.url, `https://${request.headers.host}`).search);
    response.setHeader('Content-Type', result.contentType);
    response.setHeader(
      'Cache-Control',
      result.status === 200 ? 'public, max-age=300, s-maxage=300' : 'no-store',
    );
    response.status(result.status).send(result.body);
  } catch (error) {
    response.status(502).json({ error: error instanceof Error ? error.message : 'Unable to reach the official Loksewa feed.' });
  }
}
