export const FEED_REQUEST_TIMEOUT_MS = 20_000;

export async function withFeedRequestTimeout<T>(
  request: (signal: AbortSignal) => Promise<T>,
  timeoutMs = FEED_REQUEST_TIMEOUT_MS,
): Promise<T> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await request(controller.signal);
  } finally {
    clearTimeout(timeoutId);
  }
}
