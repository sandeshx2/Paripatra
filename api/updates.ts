import { fetchOfficialFeed, setFeedCacheHeaders } from '../server/proxy.js';
import type { VercelRequest, VercelResponse } from '../server/vercel.js';

export default async function handler(request: VercelRequest, response: VercelResponse): Promise<void> {
  try {
    const result = await fetchOfficialFeed('updates', new URL(request.url, `https://${request.headers.host}`).search);
    response.setHeader('Content-Type', result.contentType);
    setFeedCacheHeaders(response, result);
    response.status(result.status).send(result.body);
  } catch (error) {
    response.setHeader('Cache-Control', 'no-store');
    response.status(502).json({ error: error instanceof Error ? error.message : 'Unable to reach the official updates feed.' });
  }
}
