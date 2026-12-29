import { fetchUpdates } from '../server/news.js';
import { setFeedCacheHeaders } from '../server/proxy.js';
import type { HandlerRequest, HandlerResponse } from '../server/http.js';

export default async function handler(request: HandlerRequest, response: HandlerResponse): Promise<void> {
  try {
    const result = await fetchUpdates(new URL(request.url, `https://${request.headers.host}`).search);
    response.setHeader('Content-Type', result.contentType);
    setFeedCacheHeaders(response, result);
    response.status(result.status).send(result.body);
  } catch (error) {
    response.setHeader('Cache-Control', 'no-store');
    response.status(502).json({ error: error instanceof Error ? error.message : 'Unable to reach the official updates feed.' });
  }
}
