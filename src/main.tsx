import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowUp,
  Bookmark,
  ChevronDown,
  FileText,
  LoaderCircle,
  Moon,
  RefreshCw,
  Search,
  Sun,
} from 'lucide-react';
import { StoryAccordion } from './components/StoryAccordion';
import { InstallApp } from './components/InstallApp';
import { NepaliCalendar } from './components/NepaliCalendar';
import { initInstallCapture, registerServiceWorker } from './pwa';
import {
  isCombinedFeedReady,
  resolveReadyFeedStatus,
  waitForAnyFeedSuccess,
} from './feed-readiness';
import { withFeedRequestTimeout } from './feed-request';
import type {
  FeedResponse,
  FeedStatus,
  LoksewaResponse,
  PrimaryFeed,
  RawFeedItem,
  StoryItem,
  TopicFilter,
} from './types';
import { loadSavedStories, normalizeFeedItem, persistSavedStories } from './utils';
import { applyViewSeo } from './seo';
import './styles.css';

const UPDATES_URL = '/api/updates';
const LOKSEWA_URL = '/api/loksewa';
const IPO_URL = '/api/ipo';
const OFFICIAL_PORTAL_URL = 'https://nepal.gov.np';
const SHARESANSAR_IPO_URL = 'https://www.sharesansar.com/category/ipo-fpo-news';
const SLICE_TTL_MS = 5 * 60 * 1000;
const EXIT_DURATION_MS = 130;
const HOLD_GRACE_MS = 240;
const ENTER_DURATION_MS = 240;

type SliceKey = 'gov' | 'ipo' | 'tender' | 'loksewa';
type SwitchPhase = 'idle' | 'exiting' | 'holding' | 'entering';

interface CursorSliceState {
  stories: StoryItem[];
  cursor: string | null;
  loaded: boolean;
  attempted: boolean;
  error: boolean;
  fetchedAt: number;
}

interface LoksewaSliceState {
  stories: StoryItem[];
  page: number;
  hasMore: boolean;
  loaded: boolean;
  attempted: boolean;
  error: boolean;
  fetchedAt: number;
}

interface FeedSlices {
  gov: CursorSliceState;
  ipo: CursorSliceState;
  tender: CursorSliceState;
  loksewa: LoksewaSliceState;
}

const INITIAL_CURSOR_SLICE: CursorSliceState = {
  stories: [],
  cursor: null,
  loaded: false,
  attempted: false,
  error: false,
  fetchedAt: 0,
};

const INITIAL_SLICES: FeedSlices = {
  gov: { ...INITIAL_CURSOR_SLICE },
  ipo: { ...INITIAL_CURSOR_SLICE },
  tender: { ...INITIAL_CURSOR_SLICE },
  loksewa: {
    stories: [],
    page: 1,
    hasMore: false,
    loaded: false,
    attempted: false,
    error: false,
    fetchedAt: 0,
  },
};

const FEED_META: Record<
  PrimaryFeed,
  { heading: string; subheading: string; showFilters: boolean }
> = {
  top: {
    heading: 'Top briefings',
    subheading:
      'Nepal government policy updates, tenders, Loksewa notices, and Sharesansar IPO filings. Click any headline to expand its brief.',
    showFilters: true,
  },
  latest: {
    heading: 'Latest wire',
    subheading:
      'Chronological updates from Singha Durbar ministries, Public Service Commission, and Sharesansar.',
    showFilters: true,
  },
  ipo: {
    heading: 'NEPSE IPOs & filings',
    subheading:
      'Open MeroShare issues, SEBON approvals, and Sharesansar IPO/FPO coverage.',
    showFilters: false,
  },
  saved: {
    heading: 'Saved headlines',
    subheading: 'Briefings you bookmarked for follow-up reading.',
    showFilters: false,
  },
};

const PRIMARY_TABS: ReadonlyArray<readonly [PrimaryFeed, string]> = [
  ['top', 'Top'],
  ['latest', 'Latest'],
  ['ipo', 'IPO'],
  ['saved', 'Saved'],
];

const TOPIC_FILTERS: ReadonlyArray<readonly [TopicFilter, string]> = [
  ['all', 'All'],
  ['government', 'Government'],
  ['tender', 'Tender'],
  ['loksewa', 'Loksewa'],
];

function getInitialRouteState(): { feed: PrimaryFeed; topic: TopicFilter } {
  const params = new URLSearchParams(window.location.search);
  if (params.get('feed') === 'ipo') return { feed: 'ipo', topic: 'ipo' };
  if (params.get('feed') === 'saved') return { feed: 'saved', topic: 'all' };
  if (params.get('feed') === 'loksewa') return { feed: 'latest', topic: 'loksewa' };
  if (params.get('department') === 'Tender') return { feed: 'latest', topic: 'tender' };
  if (params.get('sort') === 'top') return { feed: 'top', topic: 'all' };
  return { feed: 'top', topic: 'all' };
}

function dedupeStories(stories: StoryItem[]): StoryItem[] {
  const seen = new Set<string>();
  return stories.filter((story) => {
    const dedupeKey = story.url || story.key;
    if (seen.has(dedupeKey)) return false;
    seen.add(dedupeKey);
    return true;
  });
}

function sortStories(stories: StoryItem[], feed: PrimaryFeed): StoryItem[] {
  if (feed === 'top') {
    return [...stories].sort((a, b) => {
      if (b.likesCount !== a.likesCount) return b.likesCount - a.likesCount;
      return b.timestamp - a.timestamp;
    });
  }
  if (feed === 'latest') {
    return [...stories].sort((a, b) => b.timestamp - a.timestamp);
  }
  return stories;
}

function appendUniqueStories(current: StoryItem[], incoming: StoryItem[]): StoryItem[] {
  const existing = new Set(current.map((story) => story.url || story.key));
  const additions = dedupeStories(incoming).filter(
    (story) => !existing.has(story.url || story.key),
  );
  return additions.length > 0 ? [...current, ...additions] : current;
}

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function isViewReady(feed: PrimaryFeed, topic: TopicFilter, slices: FeedSlices): boolean {
  if (feed === 'saved') return true;
  if (feed === 'ipo' || topic === 'ipo') return slices.ipo.attempted;
  if (topic === 'loksewa') return slices.loksewa.attempted;
  if (topic === 'tender') return slices.tender.attempted;
  if (topic === 'government') return slices.gov.attempted;
  return isCombinedFeedReady({
    hasStories: slices.gov.stories.length > 0 || slices.ipo.stories.length > 0,
    govAttempted: slices.gov.attempted,
    ipoAttempted: slices.ipo.attempted,
  });
}

function resolveViewState(
  feed: PrimaryFeed,
  topic: TopicFilter,
  slices: FeedSlices,
  savedStories: StoryItem[],
): {
  stories: StoryItem[];
  canLoadMore: boolean;
  hasError: boolean;
} {
  if (feed === 'saved') {
    return { stories: savedStories, canLoadMore: false, hasError: false };
  }
  if (feed === 'ipo' || topic === 'ipo') {
    return {
      stories: slices.ipo.stories,
      canLoadMore: Boolean(slices.ipo.cursor),
      hasError: !slices.ipo.loaded && slices.ipo.error,
    };
  }
  if (topic === 'loksewa') {
    return {
      stories: slices.loksewa.stories,
      canLoadMore: slices.loksewa.hasMore,
      hasError: !slices.loksewa.loaded && slices.loksewa.error,
    };
  }
  if (topic === 'tender') {
    return {
      stories: sortStories(
        slices.tender.stories.filter((story) => story.topic === 'tender'),
        feed,
      ),
      canLoadMore: Boolean(slices.tender.cursor),
      hasError: !slices.tender.loaded && slices.tender.error,
    };
  }
  if (topic === 'government') {
    return {
      stories: sortStories(
        slices.gov.stories.filter((story) => story.topic === 'government'),
        feed,
      ),
      canLoadMore: Boolean(slices.gov.cursor),
      hasError: !slices.gov.loaded && slices.gov.error,
    };
  }

  const combined = dedupeStories([...slices.gov.stories, ...slices.ipo.stories]);
  const bothFailed =
    !slices.gov.loaded && !slices.ipo.loaded && slices.gov.error && slices.ipo.error;
  return {
    stories: sortStories(combined, feed),
    canLoadMore: Boolean(slices.gov.cursor || slices.ipo.cursor),
    hasError: bothFailed,
  };
}

function useSlidingPill<T extends string>(activeKey: T, depsKey?: string) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const buttonRefs = useRef<Map<T, HTMLButtonElement>>(new Map());
  const hasMeasuredRef = useRef(false);
  const [pill, setPill] = useState({
    left: 0,
    top: 0,
    width: 0,
    height: 0,
    ready: false,
    animated: false,
  });

  const measure = useCallback(
    (allowAnimate: boolean) => {
      const activeBtn = buttonRefs.current.get(activeKey);
      if (!activeBtn) return;
      const left = activeBtn.offsetLeft;
      const top = activeBtn.offsetTop;
      const width = activeBtn.offsetWidth;
      const height = activeBtn.offsetHeight;
      if (width === 0 || height === 0) return;

      const animated = allowAnimate && hasMeasuredRef.current;
      hasMeasuredRef.current = true;
      setPill((current) => {
        if (
          current.left === left &&
          current.top === top &&
          current.width === width &&
          current.height === height &&
          current.ready &&
          current.animated === animated
        ) {
          return current;
        }
        return { left, top, width, height, ready: true, animated };
      });
    },
    [activeKey],
  );

  useLayoutEffect(() => {
    measure(true);
  }, [measure, depsKey]);

  useEffect(() => {
    const container = listRef.current;
    const activeBtn = buttonRefs.current.get(activeKey);
    if (!container || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => measure(false));
    observer.observe(container);
    if (activeBtn) observer.observe(activeBtn);
    return () => observer.disconnect();
  }, [activeKey, measure]);

  useEffect(() => {
    let cancelled = false;
    document.fonts?.ready?.then(() => {
      if (!cancelled) measure(false);
    });
    return () => {
      cancelled = true;
    };
  }, [measure]);

  const setButtonRef = useCallback(
    (key: T) => (element: HTMLButtonElement | null) => {
      if (element) buttonRefs.current.set(key, element);
      else buttonRefs.current.delete(key);
    },
    [],
  );

  return { listRef, setButtonRef, pill };
}

interface TopicFilterBarProps {
  activeTopic: TopicFilter;
  onSelectTopic: (topic: TopicFilter) => void;
}

function TopicFilterBar({ activeTopic, onSelectTopic }: TopicFilterBarProps) {
  const { listRef, setButtonRef, pill } = useSlidingPill(activeTopic);

  return (
    <div className="topic-filter-wrap">
      <div
        ref={listRef}
        role="tablist"
        aria-label="Filter headlines by topic"
        className={`pill-tablist${pill.ready ? ' has-indicator' : ''}`}
        onKeyDown={(event: React.KeyboardEvent<HTMLDivElement>) => {
          const idx = TOPIC_FILTERS.findIndex(([key]) => key === activeTopic);
          let nextIdx = idx;
          if (event.key === 'ArrowRight') nextIdx = (idx + 1) % TOPIC_FILTERS.length;
          else if (event.key === 'ArrowLeft')
            nextIdx = (idx - 1 + TOPIC_FILTERS.length) % TOPIC_FILTERS.length;
          else if (event.key === 'Home') nextIdx = 0;
          else if (event.key === 'End') nextIdx = TOPIC_FILTERS.length - 1;
          else return;

          event.preventDefault();
          const nextTopic = TOPIC_FILTERS[nextIdx][0];
          onSelectTopic(nextTopic);
          document.getElementById(`topic-tab-${nextTopic}`)?.focus();
        }}
      >
        <span
          aria-hidden="true"
          className={`pill-indicator${pill.ready ? ' is-ready' : ''}${
            pill.animated ? ' is-animated' : ''
          }`}
          style={{
            width: `${pill.width}px`,
            height: `${pill.height}px`,
            transform: `translate3d(${pill.left}px, ${pill.top}px, 0)`,
          }}
        />
        {TOPIC_FILTERS.map(([topicKey, topicLabel]) => {
          const selected = activeTopic === topicKey;
          return (
            <button
              key={topicKey}
              ref={setButtonRef(topicKey)}
              id={`topic-tab-${topicKey}`}
              type="button"
              role="tab"
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              className={`topic-filter-btn${selected ? ' is-active' : ''}`}
              onClick={() => onSelectTopic(topicKey)}
            >
              {topicLabel}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function App() {
  const initialRoute = useMemo(() => getInitialRouteState(), []);
  const [activeFeed, setActiveFeed] = useState<PrimaryFeed>(initialRoute.feed);
  const [activeTopic, setActiveTopic] = useState<TopicFilter>(initialRoute.topic);

  const [displayedView, setDisplayedView] = useState<{
    feed: PrimaryFeed;
    topic: TopicFilter;
  }>({ feed: initialRoute.feed, topic: initialRoute.topic });
  const [switchPhase, setSwitchPhase] = useState<SwitchPhase>('idle');
  const [switchDirection, setSwitchDirection] = useState<1 | -1>(1);
  const [animateHeaderOnSwitch, setAnimateHeaderOnSwitch] = useState(false);
  const [panelMinHeight, setPanelMinHeight] = useState<number | null>(null);

  const [slices, setSlices] = useState<FeedSlices>(INITIAL_SLICES);
  const slicesRef = useRef<FeedSlices>(INITIAL_SLICES);
  const inFlightRef = useRef<Partial<Record<SliceKey, Promise<boolean>>>>({});
  const mountedRef = useRef(true);

  const [status, setStatus] = useState<FeedStatus>(
    initialRoute.feed === 'saved' ? 'success' : 'loading',
  );
  const [loadingMore, setLoadingMore] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [query, setQuery] = useState('');

  const [savedStories, setSavedStories] = useState<StoryItem[]>(() => loadSavedStories());
  const [openKeys, setOpenKeys] = useState<Set<string>>(() => new Set());
  const [showScrollTop, setShowScrollTop] = useState(false);

  const autoOpenedViewsRef = useRef<Set<string>>(new Set());
  const activeViewKeyRef = useRef(`${initialRoute.feed}:${initialRoute.topic}`);
  const displayedViewRef = useRef(displayedView);
  const switchPhaseRef = useRef<SwitchPhase>('idle');
  const transitionTokenRef = useRef(0);
  const initialEntryStartedRef = useRef(false);
  const exitTimerRef = useRef<number | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const enterTimerRef = useRef<number | null>(null);
  const feedPanelRef = useRef<HTMLElement | null>(null);

  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const stored = localStorage.getItem('nepal-updates-theme');
      if (stored === 'dark' || stored === 'light') return stored;
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.classList.toggle('dark', theme === 'dark');
    document.documentElement.style.colorScheme = theme;
    try {
      localStorage.setItem('nepal-updates-theme', theme);
    } catch {
      // Theme remains active for the current session.
    }
  }, [theme]);

  useEffect(() => {
    persistSavedStories(savedStories);
  }, [savedStories]);

  useEffect(() => {
    const updateScrollTop = () => setShowScrollTop(window.scrollY > 360);
    updateScrollTop();
    window.addEventListener('scroll', updateScrollTop, { passive: true });
    return () => window.removeEventListener('scroll', updateScrollTop);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (exitTimerRef.current !== null) window.clearTimeout(exitTimerRef.current);
      if (holdTimerRef.current !== null) window.clearTimeout(holdTimerRef.current);
      if (enterTimerRef.current !== null) window.clearTimeout(enterTimerRef.current);
    };
  }, []);

  useEffect(() => {
    activeViewKeyRef.current = `${activeFeed}:${activeTopic}`;
  }, [activeFeed, activeTopic]);

  // Keep title/canonical/robots in sync for JS-rendering clients (Saved
  // stays noindex); non-JS crawlers get the home metadata + <noscript> links.
  useEffect(() => {
    applyViewSeo(activeFeed, activeTopic);
  }, [activeFeed, activeTopic]);

  useEffect(() => {
    displayedViewRef.current = displayedView;
  }, [displayedView]);

  useEffect(() => {
    switchPhaseRef.current = switchPhase;
  }, [switchPhase]);

  const updateSlices = useCallback((updater: (current: FeedSlices) => FeedSlices) => {
    const next = updater(slicesRef.current);
    slicesRef.current = next;
    if (mountedRef.current) {
      setSlices(next);
    }
  }, []);

  const clearTransitionTimers = useCallback(() => {
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (enterTimerRef.current !== null) {
      window.clearTimeout(enterTimerRef.current);
      enterTimerRef.current = null;
    }
  }, []);

  const syncUrlParams = useCallback((feed: PrimaryFeed, topic: TopicFilter) => {
    const params = new URLSearchParams(window.location.search);
    params.delete('sort');
    params.delete('department');
    params.delete('feed');

    if (feed === 'ipo') params.set('feed', 'ipo');
    else if (feed === 'saved') params.set('feed', 'saved');
    else {
      if (feed === 'top') params.set('sort', 'top');
      if (topic === 'tender') params.set('department', 'Tender');
      if (topic === 'loksewa') params.set('feed', 'loksewa');
    }

    const qs = params.toString();
    window.history.replaceState(
      {},
      '',
      `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`,
    );
  }, []);

  const fetchUpdatesSlice = useCallback(
    async ({ department, cursor }: { department?: string; cursor?: string | null }) => {
      const params = new URLSearchParams();
      if (department) params.set('department', department);
      if (cursor) params.set('cursor', cursor);
      return withFeedRequestTimeout(async (signal) => {
        const response = await fetch(`${UPDATES_URL}${params.size ? `?${params}` : ''}`, {
          headers: { Accept: 'application/json' },
          signal,
        });
        if (!response.ok) throw new Error(`Updates request failed (${response.status})`);
        const data = (await response.json()) as FeedResponse | RawFeedItem[];
        const rawItems = Array.isArray(data) ? data : data.items;
        if (!Array.isArray(rawItems)) throw new Error('Unexpected updates response');
        const approved = rawItems.filter((item) => !item.status || item.status === 'APPROVED');
        const origin = department === 'Tender' ? 'tender' : 'government';
        return {
          stories: approved.map((item, idx) => normalizeFeedItem(item, origin, idx)),
          nextCursor: Array.isArray(data) ? null : data.nextCursor ?? null,
        };
      });
    },
    [],
  );

  const fetchIpoSlice = useCallback(
    async ({ cursor }: { cursor?: string | null }) => {
      const params = new URLSearchParams();
      if (cursor) params.set('cursor', cursor);
      return withFeedRequestTimeout(async (signal) => {
        const response = await fetch(`${IPO_URL}${params.size ? `?${params}` : ''}`, {
          headers: { Accept: 'application/json' },
          signal,
        });
        if (!response.ok) throw new Error(`IPO request failed (${response.status})`);
        const data = (await response.json()) as FeedResponse;
        if (!Array.isArray(data.items)) throw new Error('Unexpected IPO response');
        return {
          stories: data.items.map((item, idx) => normalizeFeedItem(item, 'ipo', idx)),
          nextCursor: data.nextCursor ?? null,
        };
      });
    },
    [],
  );

  const fetchLoksewaSlice = useCallback(
    async ({ page }: { page: number }) => {
      return withFeedRequestTimeout(async (signal) => {
        const response = await fetch(`${LOKSEWA_URL}?page=${page}`, {
          headers: { Accept: 'application/json' },
          signal,
        });
        if (!response.ok) throw new Error(`Loksewa request failed (${response.status})`);
        const data = (await response.json()) as LoksewaResponse;
        const rawItems = data.items || data.notices || [];
        return {
          stories: rawItems.map((item, idx) => normalizeFeedItem(item, 'loksewa', idx)),
          hasMore: Boolean(data.hasMore),
        };
      });
    },
    [],
  );

  const ensureSlice = useCallback(
    async (
      key: SliceKey,
      { force = false, quiet = false }: { force?: boolean; quiet?: boolean } = {},
    ): Promise<boolean> => {
      const currentSlice = slicesRef.current[key];
      const isFresh =
        currentSlice.loaded && Date.now() - currentSlice.fetchedAt < SLICE_TTL_MS;
      if (!force && isFresh) return true;

      const existingPromise = inFlightRef.current[key];
      if (existingPromise) return existingPromise;

      const task = (async (): Promise<boolean> => {
        try {
          if (key === 'gov') {
            const result = await fetchUpdatesSlice({});
            updateSlices((prev) => ({
              ...prev,
              gov: {
                stories: result.stories,
                cursor: result.nextCursor,
                loaded: true,
                attempted: true,
                error: false,
                fetchedAt: Date.now(),
              },
            }));
          } else if (key === 'tender') {
            const result = await fetchUpdatesSlice({ department: 'Tender' });
            updateSlices((prev) => ({
              ...prev,
              tender: {
                stories: result.stories,
                cursor: result.nextCursor,
                loaded: true,
                attempted: true,
                error: false,
                fetchedAt: Date.now(),
              },
            }));
          } else if (key === 'ipo') {
            const result = await fetchIpoSlice({});
            updateSlices((prev) => ({
              ...prev,
              ipo: {
                stories: result.stories,
                cursor: result.nextCursor,
                loaded: true,
                attempted: true,
                error: false,
                fetchedAt: Date.now(),
              },
            }));
          } else {
            const result = await fetchLoksewaSlice({ page: 1 });
            updateSlices((prev) => ({
              ...prev,
              loksewa: {
                stories: result.stories,
                page: 1,
                hasMore: result.hasMore,
                loaded: true,
                attempted: true,
                error: false,
                fetchedAt: Date.now(),
              },
            }));
          }
          return true;
        } catch (error) {
          if (!quiet) {
            console.error(`Unable to load ${key} slice:`, error);
          }
          updateSlices((prev) => ({
            ...prev,
            [key]: {
              ...prev[key],
              attempted: true,
              error: !prev[key].loaded,
            },
          }));
          return false;
        }
      })();

      const trackedTask = task.finally(() => {
        if (inFlightRef.current[key] === trackedTask) {
          delete inFlightRef.current[key];
        }
      });

      inFlightRef.current[key] = trackedTask;
      return trackedTask;
    },
    [fetchIpoSlice, fetchLoksewaSlice, fetchUpdatesSlice, updateSlices],
  );

  const ensureViewData = useCallback(
    async (
      feed: PrimaryFeed,
      topic: TopicFilter,
      {
        force = false,
        updateTimestamp = true,
        waitForAll = false,
      }: { force?: boolean; updateTimestamp?: boolean; waitForAll?: boolean } = {},
    ): Promise<boolean> => {
      if (feed === 'saved') {
        return true;
      }

      let ok = false;
      let combinedTasks: Promise<boolean>[] | undefined;
      if (feed === 'ipo' || topic === 'ipo') {
        ok = await ensureSlice('ipo', { force });
      } else if (topic === 'loksewa') {
        ok = await ensureSlice('loksewa', { force });
      } else if (topic === 'tender') {
        ok = await ensureSlice('tender', { force });
      } else if (topic === 'government') {
        ok = await ensureSlice('gov', { force });
      } else {
        combinedTasks = [
          ensureSlice('gov', { force }),
          ensureSlice('ipo', { force }),
        ];
        ok = await waitForAnyFeedSuccess(combinedTasks);
        if (waitForAll) {
          const results = await Promise.all(combinedTasks);
          ok = results.some(Boolean);
        }
      }

      if (
        ok &&
        updateTimestamp &&
        mountedRef.current &&
        activeViewKeyRef.current === `${feed}:${topic}`
      ) {
        const commitLastUpdated = () => {
          if (
            mountedRef.current &&
            activeViewKeyRef.current === `${feed}:${topic}`
          ) {
            setLastUpdated(new Date());
          }
        };
        if (combinedTasks && !waitForAll) {
          void Promise.all(combinedTasks).then(commitLastUpdated);
        } else {
          commitLastUpdated();
        }
      }
      return ok;
    },
    [ensureSlice],
  );

  const refreshActiveView = useCallback(
    async ({ force = false, background = false }: { force?: boolean; background?: boolean } = {}) => {
      const feed = activeFeed;
      const topic = activeTopic;
      if (feed === 'saved') {
        setStatus('success');
        return;
      }

      const wasReady = isViewReady(feed, topic, slicesRef.current);
      setStatus(background || wasReady ? 'refreshing' : 'loading');

      const ok = await ensureViewData(feed, topic, { force, waitForAll: true });
      if (!mountedRef.current || activeViewKeyRef.current !== `${feed}:${topic}`) return;

      const resolved = resolveViewState(feed, topic, slicesRef.current, savedStories);
      const ready = isViewReady(feed, topic, slicesRef.current);
      setStatus(ready ? (ok || !resolved.hasError ? 'success' : 'error') : 'loading');
    },
    [activeFeed, activeTopic, ensureViewData, savedStories],
  );

  // Initial bootstrap + background prefetch of sibling sections so switches feel instant
  useEffect(() => {
    let cancelled = false;
    let prefetchTimer: number | null = null;

    const bootstrap = async () => {
      const { feed, topic } = initialRoute;
      if (feed !== 'saved') {
        setStatus('loading');
        const ok = await ensureViewData(feed, topic);
        if (
          cancelled ||
          !mountedRef.current ||
          activeViewKeyRef.current !== `${feed}:${topic}`
        ) {
          return;
        }

        const resolved = resolveViewState(feed, topic, slicesRef.current, savedStories);
        const ready = isViewReady(feed, topic, slicesRef.current);
        setStatus(ready ? (ok || !resolved.hasError ? 'success' : 'error') : 'loading');

        if (ready && !prefersReducedMotion() && !initialEntryStartedRef.current) {
          initialEntryStartedRef.current = true;
          setSwitchDirection(1);
          setAnimateHeaderOnSwitch(false);
          setSwitchPhase('entering');
          enterTimerRef.current = window.setTimeout(() => {
            if (mountedRef.current) setSwitchPhase('idle');
          }, ENTER_DURATION_MS);
        }
      }

      prefetchTimer = window.setTimeout(() => {
        if (cancelled || !mountedRef.current) return;
        const targets: SliceKey[] = ['gov', 'ipo', 'tender', 'loksewa'];
        for (const key of targets) {
          if (!slicesRef.current[key].attempted) {
            void ensureSlice(key, { quiet: true });
          }
        }
      }, 350);
    };

    void bootstrap();

    return () => {
      cancelled = true;
      if (prefetchTimer !== null) window.clearTimeout(prefetchTimer);
    };
    // Run once on initial mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Periodic background refresh every 5 minutes
  useEffect(() => {
    if (activeFeed === 'saved') return;
    const intervalId = window.setInterval(
      () => void refreshActiveView({ force: true, background: true }),
      SLICE_TTL_MS,
    );
    return () => window.clearInterval(intervalId);
  }, [activeFeed, activeTopic, refreshActiveView]);

  const enterNewView = useCallback(
    (nextFeed: PrimaryFeed, nextTopic: TopicFilter, token: number, animate: boolean) => {
      if (!mountedRef.current || transitionTokenRef.current !== token) return;
      clearTransitionTimers();

      const resolved = resolveViewState(nextFeed, nextTopic, slicesRef.current, savedStories);
      const ready = isViewReady(nextFeed, nextTopic, slicesRef.current);

      const nextDisplayedView = { feed: nextFeed, topic: nextTopic };
      displayedViewRef.current = nextDisplayedView;
      setDisplayedView(nextDisplayedView);
      setPanelMinHeight(null);
      setStatus(ready ? (resolved.hasError ? 'error' : 'success') : 'loading');

      if (!animate || prefersReducedMotion()) {
        setSwitchPhase('idle');
        return;
      }

      setSwitchPhase('entering');
      enterTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current && transitionTokenRef.current === token) {
          setSwitchPhase('idle');
        }
      }, ENTER_DURATION_MS);
    },
    [clearTransitionTimers, savedStories],
  );

  const navigateView = useCallback(
    (nextFeed: PrimaryFeed, nextTopic: TopicFilter) => {
      if (nextFeed === activeFeed && nextTopic === activeTopic) return;

      let dir: 1 | -1 = 1;
      if (nextFeed !== activeFeed) {
        const prevIdx = PRIMARY_TABS.findIndex(([key]) => key === activeFeed);
        const nextIdx = PRIMARY_TABS.findIndex(([key]) => key === nextFeed);
        dir = nextIdx >= prevIdx ? 1 : -1;
      } else {
        const prevIdx = TOPIC_FILTERS.findIndex(([key]) => key === activeTopic);
        const nextIdx = TOPIC_FILTERS.findIndex(([key]) => key === nextTopic);
        dir = nextIdx >= prevIdx ? 1 : -1;
      }

      const headerChanged = nextFeed !== displayedViewRef.current.feed;
      setActiveFeed(nextFeed);
      setActiveTopic(nextTopic);
      activeViewKeyRef.current = `${nextFeed}:${nextTopic}`;
      syncUrlParams(nextFeed, nextTopic);

      transitionTokenRef.current += 1;
      const token = transitionTokenRef.current;
      clearTransitionTimers();
      let nextViewEntered = false;
      const enterNextView = (animate: boolean) => {
        if (nextViewEntered || !mountedRef.current || transitionTokenRef.current !== token) return;
        nextViewEntered = true;
        enterNewView(nextFeed, nextTopic, token, animate);
      };

      const dataPromise = ensureViewData(nextFeed, nextTopic);
      const currentPhase = switchPhaseRef.current;
      const alreadyReady = isViewReady(nextFeed, nextTopic, slicesRef.current);

      if (prefersReducedMotion()) {
        if (alreadyReady) {
          enterNextView(false);
        } else {
          setStatus('loading');
          void dataPromise.then(() => {
            enterNextView(false);
          });
        }
        return;
      }

      setSwitchDirection(dir);
      setAnimateHeaderOnSwitch(headerChanged);

      // If previous panel was already faded out in holding, skip repeating exit animation
      if (currentPhase === 'holding') {
        if (alreadyReady) {
          enterNextView(true);
        } else {
          holdTimerRef.current = window.setTimeout(() => {
            enterNextView(true);
          }, HOLD_GRACE_MS);
          void dataPromise.then(() => {
            enterNextView(true);
          });
        }
        return;
      }

      if (
        (currentPhase === 'idle' || currentPhase === 'entering') &&
        feedPanelRef.current
      ) {
        setPanelMinHeight(feedPanelRef.current.offsetHeight);
      }

      setSwitchPhase('exiting');

      // Keep track of whether exit finished so an async load resolving early waits for exit
      let exitDone = false;
      let dataSettled = alreadyReady;

      void dataPromise.then(() => {
        dataSettled = true;
        if (!mountedRef.current || transitionTokenRef.current !== token) return;
        if (exitDone) {
          enterNextView(true);
        }
      });

      exitTimerRef.current = window.setTimeout(() => {
        exitDone = true;
        if (!mountedRef.current || transitionTokenRef.current !== token) return;

        if (dataSettled || isViewReady(nextFeed, nextTopic, slicesRef.current)) {
          enterNextView(true);
          return;
        }

        // Wait briefly at opacity: 0 before revealing skeletons so split-second fetches stay invisible
        setSwitchPhase('holding');
        holdTimerRef.current = window.setTimeout(() => {
          enterNextView(true);
        }, HOLD_GRACE_MS);
      }, EXIT_DURATION_MS);
    },
    [
      activeFeed,
      activeTopic,
      clearTransitionTimers,
      ensureViewData,
      enterNewView,
      syncUrlParams,
    ],
  );

  // If skeletons appeared during a slow load and the fetch just finished, crossfade into stories
  useEffect(() => {
    if (
      displayedView.feed !== 'saved' &&
      activeViewKeyRef.current === `${displayedView.feed}:${displayedView.topic}` &&
      isViewReady(displayedView.feed, displayedView.topic, slices)
    ) {
      const resolved = resolveViewState(
        displayedView.feed,
        displayedView.topic,
        slices,
        savedStories,
      );
      const readyStatus = resolveReadyFeedStatus(status, resolved.hasError);
      if (!readyStatus) return;
      setStatus(readyStatus);
      if (
        displayedView.feed === initialRoute.feed &&
        displayedView.topic === initialRoute.topic
      ) {
        initialEntryStartedRef.current = true;
      }
      if (!prefersReducedMotion()) {
        setSwitchPhase('entering');
        if (enterTimerRef.current !== null) window.clearTimeout(enterTimerRef.current);
        enterTimerRef.current = window.setTimeout(() => {
          if (mountedRef.current) setSwitchPhase('idle');
        }, ENTER_DURATION_MS);
      }
    }
  }, [displayedView, savedStories, slices, status]);

  const handleFeedChange = useCallback(
    (nextFeed: PrimaryFeed) => {
      const nextTopic = nextFeed !== 'ipo' && activeTopic === 'ipo' ? 'all' : activeTopic;
      navigateView(nextFeed, nextTopic);
    },
    [activeTopic, navigateView],
  );

  const handleTopicChange = useCallback(
    (nextTopic: TopicFilter) => {
      navigateView(activeFeed, nextTopic);
    },
    [activeFeed, navigateView],
  );

  const handleLoadMore = async () => {
    if (loadingMore) return;
    const targetFeed = displayedView.feed;
    const targetTopic = displayedView.topic;
    const requestViewKey = `${targetFeed}:${targetTopic}`;
    setLoadingMore(true);
    try {
      if (targetFeed === 'ipo' || targetTopic === 'ipo') {
        const cursor = slicesRef.current.ipo.cursor;
        if (!cursor) return;
        const result = await fetchIpoSlice({ cursor });
        if (!mountedRef.current) return;
        updateSlices((prev) => ({
          ...prev,
          ipo: {
            ...prev.ipo,
            stories: appendUniqueStories(prev.ipo.stories, result.stories),
            cursor: result.nextCursor,
          },
        }));
        return;
      }

      if (targetTopic === 'loksewa') {
        const { hasMore, page } = slicesRef.current.loksewa;
        if (!hasMore) return;
        const nextPage = page + 1;
        const result = await fetchLoksewaSlice({ page: nextPage });
        if (!mountedRef.current) return;
        updateSlices((prev) => ({
          ...prev,
          loksewa: {
            ...prev.loksewa,
            stories: appendUniqueStories(prev.loksewa.stories, result.stories),
            page: nextPage,
            hasMore: result.hasMore,
          },
        }));
        return;
      }

      if (targetTopic === 'tender') {
        const cursor = slicesRef.current.tender.cursor;
        if (!cursor) return;
        const result = await fetchUpdatesSlice({ department: 'Tender', cursor });
        if (!mountedRef.current) return;
        updateSlices((prev) => ({
          ...prev,
          tender: {
            ...prev.tender,
            stories: appendUniqueStories(prev.tender.stories, result.stories),
            cursor: result.nextCursor,
          },
        }));
        return;
      }

      if (targetTopic === 'government') {
        const cursor = slicesRef.current.gov.cursor;
        if (!cursor) return;
        const result = await fetchUpdatesSlice({ cursor });
        if (!mountedRef.current) return;
        updateSlices((prev) => ({
          ...prev,
          gov: {
            ...prev.gov,
            stories: appendUniqueStories(prev.gov.stories, result.stories),
            cursor: result.nextCursor,
          },
        }));
        return;
      }

      const govCursor = slicesRef.current.gov.cursor;
      const ipoCursor = slicesRef.current.ipo.cursor;
      const [govSettled, ipoSettled] = await Promise.allSettled([
        govCursor ? fetchUpdatesSlice({ cursor: govCursor }) : Promise.resolve(null),
        ipoCursor ? fetchIpoSlice({ cursor: ipoCursor }) : Promise.resolve(null),
      ]);
      if (!mountedRef.current || activeViewKeyRef.current !== requestViewKey) return;

      updateSlices((prev) => {
        let nextGov = prev.gov;
        let nextIpo = prev.ipo;
        if (govSettled.status === 'fulfilled' && govSettled.value) {
          nextGov = {
            ...prev.gov,
            stories: appendUniqueStories(prev.gov.stories, govSettled.value.stories),
            cursor: govSettled.value.nextCursor,
          };
        }
        if (ipoSettled.status === 'fulfilled' && ipoSettled.value) {
          nextIpo = {
            ...prev.ipo,
            stories: appendUniqueStories(prev.ipo.stories, ipoSettled.value.stories),
            cursor: ipoSettled.value.nextCursor,
          };
        }
        return { ...prev, gov: nextGov, ipo: nextIpo };
      });
    } catch (error) {
      console.error('Unable to load more stories:', error);
    } finally {
      if (mountedRef.current) setLoadingMore(false);
    }
  };

  const savedKeys = useMemo(
    () => new Set(savedStories.map((story) => story.key)),
    [savedStories],
  );

  const toggleSaveStory = useCallback((story: StoryItem) => {
    setSavedStories((current) => {
      const exists = current.some((item) => item.key === story.key);
      if (exists) return current.filter((item) => item.key !== story.key);
      return [story, ...current];
    });
  }, []);

  const toggleOpenStory = useCallback((key: string) => {
    setOpenKeys((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const combinedAllCount = useMemo(
    () => dedupeStories([...slices.gov.stories, ...slices.ipo.stories]).length,
    [slices.gov.stories, slices.ipo.stories],
  );

  const primaryBadgeKey = `${combinedAllCount}:${slices.ipo.stories.length}:${savedStories.length}:${status === 'error' ? 1 : 0}`;
  const {
    listRef: primaryListRef,
    setButtonRef: setPrimaryButtonRef,
    pill: primaryPill,
  } = useSlidingPill(activeFeed, primaryBadgeKey);

  const resolvedDisplayed = useMemo(
    () =>
      resolveViewState(
        displayedView.feed,
        displayedView.topic,
        slices,
        savedStories,
      ),
    [displayedView.feed, displayedView.topic, savedStories, slices],
  );

  const visibleStories = useMemo(() => {
    const base = resolvedDisplayed.stories;
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return base;

    return base.filter((story) =>
      `${story.title} ${story.titleEn ?? ''} ${story.content} ${story.source} ${story.categoryLabel}`
        .toLocaleLowerCase()
        .includes(needle),
    );
  }, [query, resolvedDisplayed.stories]);

  // Pre-expand the first story once per Top or IPO view (matching Folio design demo)
  useEffect(() => {
    if (displayedView.feed !== 'top' && displayedView.feed !== 'ipo') return;
    if (switchPhase === 'exiting' || switchPhase === 'holding') return;
    if (visibleStories.length === 0) return;
    const viewKey = `${displayedView.feed}:${displayedView.topic}`;
    if (autoOpenedViewsRef.current.has(viewKey)) return;
    autoOpenedViewsRef.current.add(viewKey);
    const firstKey = visibleStories[0].key;
    setOpenKeys((current) => {
      if (current.has(firstKey)) return current;
      const next = new Set(current);
      next.add(firstKey);
      return next;
    });
  }, [displayedView.feed, displayedView.topic, switchPhase, visibleStories]);

  const canLoadMore = resolvedDisplayed.canLoadMore;

  const activeMeta = FEED_META[activeFeed];
  const displayedMeta = FEED_META[displayedView.feed];
  const isCombinedAllView =
    displayedView.topic === 'all' &&
    (displayedView.feed === 'top' || displayedView.feed === 'latest');
  const isDisplayedReady = isCombinedAllView
    ? isCombinedFeedReady({
        hasStories: visibleStories.length > 0,
        govAttempted: slices.gov.attempted,
        ipoAttempted: slices.ipo.attempted,
      })
    : isViewReady(displayedView.feed, displayedView.topic, slices);

  const editionTimeText = useMemo(() => {
    if (status === 'error' && !lastUpdated) return 'Offline';
    if (!lastUpdated) return 'Connecting…';
    const time = lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return `Updated ${time}`;
  }, [lastUpdated, status]);

  const externalFeedUrl =
    displayedView.feed === 'ipo' || displayedView.topic === 'ipo'
      ? SHARESANSAR_IPO_URL
      : `${OFFICIAL_PORTAL_URL}/updates`;

  const stagePhaseClass =
    switchPhase === 'exiting'
      ? ' is-exiting'
      : switchPhase === 'holding'
        ? ' is-holding'
        : switchPhase === 'entering'
          ? ' is-entering'
          : '';

  const headerPhaseClass =
    switchPhase === 'idle' || !animateHeaderOnSwitch ? '' : stagePhaseClass;
  const stageStyle = { '--switch-dir': switchDirection } as React.CSSProperties;

  return (
    <div className="folio-page">
      <a className="skip-link" href="#feed-content">
        Skip to briefings
      </a>

      <main className="folio-main">
        <div className="folio-canvas">
          {/* Slim Top Bar */}
          <div className="folio-topbar">
            <a
              className="folio-brand"
              href="#top"
              onClick={(event) => {
                event.preventDefault();
                navigateView('top', 'all');
              }}
            >
              <svg
                className="folio-brand-mark"
                viewBox="0 0 100 100"
                fill="none"
                aria-hidden="true"
              >
                <defs>
                  <clipPath id="paripatra-brand-cut">
                    <polygon points="34,14 92,14 92,82.3 12,82.3 12,32 24.5,32" />
                  </clipPath>
                </defs>
                <g clipPath="url(#paripatra-brand-cut)">
                  <path
                    className="folio-brand-stroke folio-brand-stroke--1"
                    pathLength={1}
                    d="M 29 20 L 68 20 L 80 41 L 67.5 62.5 L 44.5 62.5 L 34.4 80"
                  />
                  <path
                    className="folio-brand-stroke folio-brand-stroke--2"
                    pathLength={1}
                    d="M 25 28 L 63.5 28 L 71 41 L 63 54.5 L 38 54.5 L 23.6 80"
                  />
                  <path
                    className="folio-brand-stroke folio-brand-stroke--3"
                    pathLength={1}
                    d="M 29.5 44 L 25 36.5 L 58.5 36.5 L 61.5 41.5 L 58 47 L 33.5 47 L 19 72.5 L 23 79.5 L 36.2 79.5"
                  />
                </g>
              </svg>
              <span className="folio-brand-title">Paripatra</span>
            </a>

            <nav aria-label="Primary feeds">
              <div
                ref={primaryListRef}
                role="tablist"
                aria-label="News feeds"
                className={`pill-tablist${primaryPill.ready ? ' has-indicator' : ''}`}
                onKeyDown={(event: React.KeyboardEvent<HTMLDivElement>) => {
                  const idx = PRIMARY_TABS.findIndex(([key]) => key === activeFeed);
                  let nextIdx = idx;
                  if (event.key === 'ArrowRight') nextIdx = (idx + 1) % PRIMARY_TABS.length;
                  else if (event.key === 'ArrowLeft')
                    nextIdx = (idx - 1 + PRIMARY_TABS.length) % PRIMARY_TABS.length;
                  else if (event.key === 'Home') nextIdx = 0;
                  else if (event.key === 'End') nextIdx = PRIMARY_TABS.length - 1;
                  else return;

                  event.preventDefault();
                  const nextKey = PRIMARY_TABS[nextIdx][0];
                  handleFeedChange(nextKey);
                  document.getElementById(`tab-${nextKey}`)?.focus();
                }}
              >
                <span
                  aria-hidden="true"
                  className={`pill-indicator${primaryPill.ready ? ' is-ready' : ''}${
                    primaryPill.animated ? ' is-animated' : ''
                  }`}
                  style={{
                    width: `${primaryPill.width}px`,
                    height: `${primaryPill.height}px`,
                    transform: `translate3d(${primaryPill.left}px, ${primaryPill.top}px, 0)`,
                  }}
                />
                {PRIMARY_TABS.map(([key, label]) => {
                  const selected = activeFeed === key;
                  return (
                    <button
                      key={key}
                      ref={setPrimaryButtonRef(key)}
                      id={`tab-${key}`}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      aria-controls={`panel-${key}`}
                      tabIndex={selected ? 0 : -1}
                      className={`feed-tab${selected ? ' is-active' : ''}`}
                      onClick={() => handleFeedChange(key)}
                    >
                      <span>{label}</span>
                      {key === 'latest' ? (
                        <span
                          aria-label={status === 'error' ? 'Feed offline' : 'Live updates'}
                          className={`badge-dot${status === 'error' ? ' is-error' : ''}`}
                        />
                      ) : (
                        <span className="badge-numeric">
                          {key === 'top'
                            ? combinedAllCount
                            : key === 'ipo'
                              ? slices.ipo.stories.length
                              : savedStories.length}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </nav>

            <div className="topbar-utilities">
              <span className="edition-stamp">{editionTimeText}</span>
              <InstallApp />
              <button
                type="button"
                className="icon-circle-btn"
                aria-label="Refresh headlines"
                title="Refresh headlines"
                disabled={status === 'loading' || status === 'refreshing'}
                onClick={() => void refreshActiveView({ force: true, background: true })}
              >
                <RefreshCw
                  className={`ui-icon${
                    status === 'refreshing' || status === 'loading' ? ' spin' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>
              <button
                type="button"
                className="icon-circle-btn"
                aria-label={theme === 'dark' ? 'Toggle light reader mode' : 'Toggle dark reader mode'}
                title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                onClick={() => setTheme((current) => (current === 'dark' ? 'light' : 'dark'))}
              >
                {theme === 'dark' ? (
                  <Sun className="ui-icon" aria-hidden="true" />
                ) : (
                  <Moon className="ui-icon" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          {/* Canvas Header + Topic Sub-Filter */}
          <header className="folio-header">
            <div
              key={displayedView.feed}
              className={`folio-header-copy${headerPhaseClass}`}
              style={stageStyle}
            >
              <h1 id="feed-heading" className="folio-heading">
                {displayedMeta.heading}
              </h1>
              <p id="feed-subheading" className="folio-subheading">
                {displayedMeta.subheading}
              </p>
            </div>

            {activeMeta.showFilters && (
              <TopicFilterBar activeTopic={activeTopic} onSelectTopic={handleTopicChange} />
            )}
          </header>

          {/* Nepali Calendar: today in Nepal at a glance, expands to BS month grid */}
          <NepaliCalendar />

          {/* Quiet Search Row */}
          <div className="folio-search-row">
            <label className="search-field">
              <Search className="ui-icon" aria-hidden="true" />
              <input
                type="text"
                name="search-headlines"
                autoComplete="off"
                spellCheck={false}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search headlines, ministries, or IPO companies…"
                aria-label="Search headlines"
              />
              {query && (
                <button
                  type="button"
                  className="search-clear-btn"
                  onClick={() => setQuery('')}
                  aria-label="Clear search"
                >
                  ×
                </button>
              )}
            </label>
            <span className="feed-count-note" aria-live="polite">
              {visibleStories.length} {visibleStories.length === 1 ? 'headline' : 'headlines'}
            </span>
          </div>

          {/* Feed Panel */}
          <section
            ref={feedPanelRef}
            id={`panel-${activeFeed}`}
            role="tabpanel"
            aria-labelledby={`tab-${activeFeed}`}
            aria-busy={
              status === 'loading' || switchPhase === 'holding' || !isDisplayedReady
            }
            className="feed-panel"
            style={panelMinHeight !== null ? { minHeight: `${panelMinHeight}px` } : undefined}
          >
            <div id="feed-content" />

            <div
              key={`${displayedView.feed}:${displayedView.topic}`}
              className={`feed-stage${stagePhaseClass}`}
              style={stageStyle}
            >
              {!isDisplayedReady && visibleStories.length === 0 && (
                <>
                  {[0, 1, 2, 3].map((slot) => (
                    <div key={slot} className="story-skeleton" aria-hidden="true">
                      <div className="skeleton-line is-short" />
                      <div className="skeleton-line is-wide" />
                    </div>
                  ))}
                </>
              )}

              {isDisplayedReady &&
                resolvedDisplayed.hasError &&
                visibleStories.length === 0 &&
                displayedView.feed !== 'saved' && (
                  <div className="folio-error-state" role="alert">
                    <span>
                      {displayedView.topic === 'loksewa'
                        ? 'The Public Service Commission feed is currently unavailable.'
                        : displayedView.feed === 'ipo' || displayedView.topic === 'ipo'
                          ? 'Unable to reach the Sharesansar IPO/FPO feed right now.'
                          : 'Unable to reach the official updates feed right now.'}
                    </span>
                    <button
                      type="button"
                      className="folio-retry-btn"
                      onClick={() => void refreshActiveView({ force: true })}
                    >
                      <RefreshCw className="ui-icon" aria-hidden="true" />
                      <span>Try again</span>
                    </button>
                  </div>
                )}

              {displayedView.feed === 'saved' && visibleStories.length === 0 && (
                <div className="folio-empty-state">
                  <Bookmark className="ui-icon" aria-hidden="true" />
                  <p className="folio-empty-title">
                    {query ? 'No saved headlines match your search' : 'No saved headlines yet'}
                  </p>
                  <p className="folio-empty-desc">
                    {query
                      ? `Nothing in your saved list matches “${query}”. Clear your search to see all saved briefings.`
                      : 'Expand any headline in Top, Latest, or IPO and select Save headline to keep it here for later reading.'}
                  </p>
                </div>
              )}

              {displayedView.feed !== 'saved' &&
                isDisplayedReady &&
                !resolvedDisplayed.hasError &&
                visibleStories.length === 0 && (
                  <div className="folio-empty-state">
                    <FileText className="ui-icon" aria-hidden="true" />
                    <p className="folio-empty-title">No headlines found</p>
                    <p className="folio-empty-desc">
                      {query
                        ? `No briefings match “${query}”. Try a different keyword or switch topic filters.`
                        : 'There are currently no briefings in this view.'}
                    </p>
                  </div>
                )}

              {visibleStories.map((story) => (
                <StoryAccordion
                  key={story.key}
                  story={story}
                  isOpen={openKeys.has(story.key)}
                  isSaved={savedKeys.has(story.key)}
                  onToggleOpen={toggleOpenStory}
                  onToggleSave={toggleSaveStory}
                />
              ))}

              {visibleStories.length > 0 && canLoadMore && (
                <div className="load-more-wrap">
                  <button
                    type="button"
                    className="load-more-btn"
                    disabled={loadingMore}
                    onClick={() => void handleLoadMore()}
                  >
                    <span>{loadingMore ? 'Loading more…' : 'Load more headlines'}</span>
                    {loadingMore ? (
                      <LoaderCircle className="ui-icon spin" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="ui-icon" aria-hidden="true" />
                    )}
                  </button>
                </div>
              )}

              {visibleStories.length > 0 && !canLoadMore && displayedView.feed !== 'saved' && (
                <div className="feed-end">
                  <span />
                  ALL CAUGHT UP
                  <span />
                </div>
              )}
            </div>
          </section>

          <footer className="folio-footer">
            <span>
              {displayedView.feed === 'ipo' || displayedView.topic === 'ipo'
                ? 'Source: Sharesansar IPO/FPO coverage'
                : 'Sources: nepal.gov.np & Sharesansar'}
            </span>
            <div className="folio-footer-links">
              <a href="https://github.com/sandeshx2/paripatra" target="_blank" rel="noreferrer">
                GitHub
              </a>
              <a href="/faq">FAQ</a>
              <a href={externalFeedUrl} target="_blank" rel="noreferrer">
                Open original feed
              </a>
            </div>
          </footer>
        </div>
      </main>

      {showScrollTop && (
        <button
          type="button"
          className="scroll-top-btn"
          aria-label="Scroll to top"
          title="Scroll to top"
          onClick={() =>
            window.scrollTo({
              top: 0,
              behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
                ? 'instant'
                : 'smooth',
            })
          }
        >
          <ArrowUp className="ui-icon" aria-hidden="true" />
          <span>Top</span>
        </button>
      )}
    </div>
  );
}

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Missing #root mount point');
// Capture `beforeinstallprompt` before first render (it fires once, around
// page load) and register the service worker (production builds only).
initInstallCapture();
registerServiceWorker();
createRoot(rootElement).render(<App />);
