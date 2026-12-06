import type { FeedStatus } from './types';

export function isCombinedFeedReady({
  hasStories,
  govAttempted,
  ipoAttempted,
}: {
  hasStories: boolean;
  govAttempted: boolean;
  ipoAttempted: boolean;
}): boolean {
  return hasStories || (govAttempted && ipoAttempted);
}

export function resolveReadyFeedStatus(
  status: FeedStatus,
  hasError: boolean,
): 'success' | 'error' | null {
  if (status === 'loading') return hasError ? 'error' : 'success';
  if (status === 'error' && !hasError) return 'success';
  return null;
}

export function waitForAnyFeedSuccess(tasks: readonly Promise<boolean>[]): Promise<boolean> {
  const successfulTasks = tasks.map((task) =>
    task.then((succeeded) => {
      if (!succeeded) throw new Error('Feed request failed');
      return true;
    }),
  );
  return Promise.any(successfulTasks).then(
    () => true,
    () => false,
  );
}
