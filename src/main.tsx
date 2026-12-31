import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { isNewsSubject, needsFrequencyCheck } from './news-topics';
import { buildNewsUrl, parseRoute } from './routes';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import {
  ArrowUp,
  ChevronDown,
  ChevronLeft,
  FileText,
  LoaderCircle,
  Moon,
  RefreshCw,
  Search,
  Sun,
} from 'lucide-react';
import { BrandMark, ReportsLoader } from './components/BrandMark';
import { FeedSelect } from './components/FeedSelect';
import { StoryAccordion } from './components/StoryAccordion';
import { InstallApp } from './components/InstallApp';
import { NepaliCalendar } from './components/NepaliCalendar';
import { initInstallCapture, registerServiceWorker } from './pwa';
import {
  isCombinedFeedReady,
  resolveReadyFeedStatus,
  waitForAnyFeedSuccess,
} from './feed-readiness';
import {
  combinedStories,
  dedupeStories,
  sortStories,
  fetchPage,
  fetchDepartmentNews,
  refreshPage,
  searchOfficialUpdates,
  type FeedPage,
  type SliceKey,
} from './feed-pages';
import type {
  AppSection,
  FeedStatus,
  PrimaryFeed,
  StoryItem,
  TopicFilter,
} from './types';
import { startWebVitals } from './web-vitals';
import { applyViewSeo } from './seo';
import './styles.css';
import './components/CalendarTools.css';

const OFFICIAL_PORTAL_URL = 'https://nepal.gov.np';
const SHARESANSAR_IPO_URL = 'https://www.sharesansar.com/category/ipo-fpo-news';
const SLICE_TTL_MS = 5 * 60 * 1000;
const EXIT_DURATION_MS = 130;
const HOLD_GRACE_MS = 240;
const ENTER_DURATION_MS = 240;

type SwitchPhase = 'idle' | 'exiting' | 'holding' | 'entering';

interface SliceState extends FeedPage {
  loaded: boolean;
  attempted: boolean;
  error: boolean;
  fetchedAt: number;
}

type FeedSlices = Record<SliceKey, SliceState>;

interface SearchState {
  query: string;
  status: 'idle' | 'loading' | 'success' | 'error';
  stories: StoryItem[];
}

const EMPTY_SEARCH_STATE: SearchState = {
  query: '',
  status: 'idle',
  stories: [],
};

const EMPTY_SLICE: SliceState = {
  stories: [],
  cursor: null,
  loaded: false,
  attempted: false,
  error: false,
  fetchedAt: 0,
};

const INITIAL_SLICES: FeedSlices = {
  gov: { ...EMPTY_SLICE },
  ipo: { ...EMPTY_SLICE },
  tender: { ...EMPTY_SLICE },
  loksewa: { ...EMPTY_SLICE },
};

const TOPIC_META: Record<
  TopicFilter,
  { heading: string; subheading: string; sortable: boolean }
> = {
  all: {
    heading: 'News briefings',
    subheading: 'Government notices, tenders, Loksewa updates and IPO news from Nepal.',
    sortable: true,
  },
  government: {
    heading: 'Government notices',
    subheading: 'Policy updates, circulars and announcements from Nepal’s ministries.',
    sortable: true,
  },
  safety: {
    heading: 'Safety alerts',
    subheading: 'Product recalls, road safety notices and disaster warnings.',
    sortable: true,
  },
  banking: {
    heading: 'Banking news',
    subheading: 'Official updates on banking, payments, loans and foreign exchange.',
    sortable: true,
  },
  health: {
    heading: 'Health notices',
    subheading: 'Public health updates, medicine recalls and vaccination notices.',
    sortable: true,
  },
  education: {
    heading: 'Education news',
    subheading: 'School notices, scholarships and updates for students and teachers.',
    sortable: true,
  },
  transport: {
    heading: 'Transport news',
    subheading: 'Road conditions, driving licences and public transport services.',
    sortable: true,
  },
  energy: {
    heading: 'Energy news',
    subheading: 'Electricity supply, hydropower projects and transmission lines.',
    sortable: true,
  },
  tech: {
    heading: 'Tech news',
    subheading: 'Cybersecurity, telecoms and digital infrastructure updates.',
    sortable: true,
  },
  tender: {
    heading: 'Tender notices',
    subheading: 'Public procurement notices and invitations to bid from government offices.',
    sortable: true,
  },
  loksewa: {
    heading: 'Loksewa notices',
    subheading: 'Vacancies, exam schedules and results from the Public Service Commission.',
    sortable: false,
  },
  ipo: {
    heading: 'NEPSE IPO news',
    subheading: 'MeroShare issues, SEBON approvals and IPO/FPO news from Sharesansar.',
    sortable: false,
  },
};

const initialRoute = parseRoute(window.location);
const ReportsSection = React.lazy(() =>
  import('./components/ReportsSection').catch(() => {
    // A long-lived installation can outlast the cached builds. Only reload
    // on a tab switch, never on direct entry or after leaving Reports.
    if (initialRoute.section !== 'reports' && /^\/reports\/?$/.test(location.pathname) && navigator.onLine) {
      location.reload();
    }
    return {
      default: () => (
        <p role="alert">
          Reports couldn’t load. <a className="story-action-link" href="/reports">Reload reports</a>
        </p>
      ),
    };
  }),
);

const SECTIONS: ReadonlyArray<readonly [AppSection, string]> = [
  ['news', 'News'],
  ['reports', 'Reports'],
];

type FeedSort = Exclude<PrimaryFeed, 'ipo'>;

const SORT_OPTIONS: ReadonlyArray<readonly [FeedSort, string]> = [
  ['top', 'Trending'],
  ['latest', 'Newest first'],
];

const TOPIC_FILTERS: ReadonlyArray<readonly [TopicFilter, string]> = [
  ['all', 'All'],
  ['government', 'Government'],
  ['safety', 'Safety'],
  ['banking', 'Banking'],
  ['health', 'Health'],
  ['tender', 'Tenders'],
  ['loksewa', 'Loksewa'],
  ['ipo', 'IPO'],
  ['education', 'Education'],
  ['transport', 'Transport'],
  ['energy', 'Energy'],
  ['tech', 'Tech'],
];

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function sliceKeys(feed: PrimaryFeed, topic: TopicFilter): SliceKey[] {
  if (feed === 'ipo') return ['ipo'];
  if (topic === 'all') return ['gov', 'ipo'];
  return [topic === 'government' || isNewsSubject(topic) ? 'gov' : topic];
}

function isViewReady(feed: PrimaryFeed, topic: TopicFilter, slices: FeedSlices): boolean {
  const keys = sliceKeys(feed, topic);
  if (keys.length === 1) return slices[keys[0]].attempted;
  return isCombinedFeedReady({
    hasStories: slices.gov.stories.length > 0 || slices.ipo.stories.length > 0,
    govAttempted: slices.gov.attempted,
    ipoAttempted: slices.ipo.attempted,
  });
}

function resolveViewState(feed: PrimaryFeed, topic: TopicFilter, slices: FeedSlices) {
  const sources = sliceKeys(feed, topic).map(key => slices[key]);
  let stories = sources[0].stories;
  // Keep fast IPO responses out of the combined feed until government news settles.
  if (sources.length > 1 && slices.gov.attempted) {
    stories = combinedStories(stories, sources[1].stories, feed);
  } else if (topic === 'government' || topic === 'tender') {
    stories = sortStories(stories.filter(story => story.topic === topic), feed);
  }
  return {
    stories,
    canLoadMore: sources[0].stories.length ? Boolean(sources[0].cursor) : sources.some(source => source.cursor),
    hasError: sources.every(source => !source.loaded && source.error),
    stale: sources.some(source => source.stale),
  };
}

function useSlidingPill<T extends string>(activeKey: T) {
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
  }, [measure]);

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
  options: typeof TOPIC_FILTERS;
  activeTopic: TopicFilter;
  onSelectTopic: (topic: TopicFilter) => void;
  onPrefetchTopic?: (topic: TopicFilter) => void;
}

function TopicFilterBar({ options, activeTopic, onSelectTopic, onPrefetchTopic }: TopicFilterBarProps) {
  return (
    <div className="topic-filter-wrap">
      <span id="topic-label">Topic</span>
      <FeedSelect
        id="topic"
        options={options}
        value={activeTopic}
        onChange={onSelectTopic}
        onOptionHover={onPrefetchTopic}
        onOpen={onPrefetchTopic && (() => {
          for (const [key] of options) onPrefetchTopic(key);
        })}
      />
    </div>
  );
}

function App() {
  const [activeSection, setActiveSection] = useState<AppSection>(initialRoute.section);
  // IPO has a dedicated feed URL. Keep the selected sort when switching back.
  const [activeSort, setActiveSort] = useState<FeedSort>(
    initialRoute.feed === 'ipo' ? 'latest' : initialRoute.feed,
  );
  const [activeTopic, setActiveTopic] = useState<TopicFilter>(initialRoute.topic);
  const activeFeed = activeTopic === 'ipo' ? 'ipo' : activeSort;

  const [displayedView, setDisplayedView] = useState<{
    feed: PrimaryFeed;
    topic: TopicFilter;
  }>({ feed: initialRoute.feed, topic: initialRoute.topic });
  const [switchPhase, setSwitchPhase] = useState<SwitchPhase>('idle');
  const [switchDirection, setSwitchDirection] = useState<1 | 0 | -1>(0);
  const [animateHeaderOnSwitch, setAnimateHeaderOnSwitch] = useState(false);
  const [panelMinHeight, setPanelMinHeight] = useState<number | null>(null);

  const [slices, setSlices] = useState<FeedSlices>(INITIAL_SLICES);
  const slicesRef = useRef<FeedSlices>(INITIAL_SLICES);
  const inFlightRef = useRef<Partial<Record<SliceKey, Promise<boolean>>>>({});
  const mountedRef = useRef(true);

  const [status, setStatus] = useState<FeedStatus>('loading');
  const [loadingMore, setLoadingMore] = useState(false);
  const [query, setQuery] = useState('');
  const [department, setDepartment] = useState('');
  const [urgentOnly, setUrgentOnly] = useState(false);
  const [pdfOnly, setPdfOnly] = useState(false);
  const [directory, setDirectory] = useState<StoryItem[]>();
  const [directoryError, setDirectoryError] = useState(false);
  const subject = isNewsSubject(displayedView.topic) ? displayedView.topic : null;
  const frequent = slices.gov.frequent ?? [];
  const topicOptions = TOPIC_FILTERS.filter(([key]) =>
    !needsFrequencyCheck(key) || frequent.includes(key) || key === activeTopic);
  const subjectStories = useMemo(() => {
    const notices = dedupeStories([...slices.gov.stories, ...(directory ?? [])]);
    if (subject) return notices.filter(story => story.tags?.includes(subject));
    return displayedView.topic === 'government' ? notices.filter(story => story.topic === 'government') : notices;
  }, [subject, slices.gov.stories, directory, displayedView.topic]);
  const departments = useMemo(() => {
    const hosts = new Map(subjectStories.map(item => [item.source, new URL(item.url).hostname] as const));
    return [...hosts.keys()].sort().map(name => [name, name, name + ' ' + hosts.get(name)] as const);
  }, [subjectStories]);
  const needsDirectory = Boolean(subject || urgentOnly || pdfOnly);
  const loadDirectory = useCallback(async () => {
    if (directory) return;
    setDirectoryError(false);
    try {
      setDirectory(await fetchDepartmentNews());
    } catch {
      setDirectoryError(true);
    }
  }, [directory]);
  useEffect(() => {
    if (activeSection === 'news' && needsDirectory) void loadDirectory();
  }, [activeSection, needsDirectory, loadDirectory]);
  const trimmedQuery = query.trim();
  const supportsServerSearch =
    displayedView.topic !== 'ipo' && displayedView.topic !== 'loksewa';
  const serverSearchActive = !department && trimmedQuery.length > 0 && supportsServerSearch;
  const [searchState, setSearchState] = useState<SearchState>(EMPTY_SEARCH_STATE);
  const [searchAttempt, setSearchAttempt] = useState(0);
  const searchNowRef = useRef(false);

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

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.classList.toggle('dark', theme === 'dark');
    document.documentElement.style.colorScheme = theme;
    const color = theme === 'dark' ? '#131313' : '#F7F9FB';
    for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
      meta.content = color;
    }
    try {
      localStorage.setItem('nepal-updates-theme', theme);
    } catch {
      // Theme remains active for the current session.
    }
  }, [theme]);

  function toggleTheme() {
    const toggle = () => setTheme(current => current === 'dark' ? 'light' : 'dark');
    if (prefersReducedMotion() || !document.startViewTransition) {
      toggle();
      return;
    }
    // Commit the palette and icon together before the browser captures the new view.
    document.startViewTransition(() => flushSync(toggle));
  }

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
    if (!serverSearchActive) {
      setSearchState((previous) =>
        previous.status === 'idle' && !previous.query ? previous : EMPTY_SEARCH_STATE,
      );
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    const delay = searchNowRef.current ? 0 : 300;
    searchNowRef.current = false;
    const timer = window.setTimeout(() => {
      setSearchState({ query: trimmedQuery, status: 'loading', stories: [] });
      void searchOfficialUpdates(trimmedQuery, controller.signal)
        .then((stories) => {
          if (cancelled || !mountedRef.current) return;
          setSearchState({ query: trimmedQuery, status: 'success', stories });
        })
        .catch((error) => {
          if (cancelled || !mountedRef.current || controller.signal.aborted) return;
          console.error('Unable to search official notices:', error);
          setSearchState({ query: trimmedQuery, status: 'error', stories: [] });
        });
    }, delay);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [serverSearchActive, trimmedQuery, searchAttempt]);

  useEffect(() => {
    activeViewKeyRef.current = `${activeFeed}:${activeTopic}`;
  }, [activeFeed, activeTopic]);

  // Keep title/canonical/robots in sync for JS-rendering clients; non-JS
  // crawlers get the home metadata + <noscript> links.
  useEffect(() => {
    applyViewSeo(activeFeed, activeTopic, activeSection);
  }, [activeFeed, activeTopic, activeSection]);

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

  const syncUrlParams = useCallback(
    (feed: PrimaryFeed, topic: TopicFilter) => {
      window.history.replaceState({}, '', buildNewsUrl(feed, topic) + window.location.hash);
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
          const result = await fetchPage(key, null, force);
          updateSlices((prev) => ({
            ...prev,
            [key]: {
              ...refreshPage(prev[key], result),
              loaded: true,
              attempted: true,
              error: false,
              fetchedAt: result.stale ? 0 : Date.now(),
            },
          }));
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
              stale: prev[key].loaded,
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
    [updateSlices],
  );

  const ensureViewData = useCallback(
    async (
      feed: PrimaryFeed,
      topic: TopicFilter,
      {
        force = false,
        waitForAll = false,
      }: { force?: boolean; waitForAll?: boolean } = {},
    ): Promise<boolean> => {
      const tasks = sliceKeys(feed, topic).map(key => ensureSlice(key, { force }));
      if (tasks.length === 1) return tasks[0];
      return waitForAll ? (await Promise.all(tasks)).some(Boolean) : waitForAnyFeedSuccess(tasks);
    },
    [ensureSlice],
  );

  const refreshActiveView = useCallback(
    async ({ force = false, background = false }: { force?: boolean; background?: boolean } = {}) => {
      const feed = activeFeed;
      const topic = activeTopic;

      const wasReady = isViewReady(feed, topic, slicesRef.current);
      setStatus(background || wasReady ? 'refreshing' : 'loading');

      const ok = await ensureViewData(feed, topic, { force, waitForAll: true });
      if (!mountedRef.current || activeViewKeyRef.current !== `${feed}:${topic}`) return;

      const resolved = resolveViewState(feed, topic, slicesRef.current);
      const ready = isViewReady(feed, topic, slicesRef.current);
      setStatus(ready ? (ok || !resolved.hasError ? 'success' : 'error') : 'loading');
    },
    [activeFeed, activeTopic, ensureViewData],
  );

  // A direction only applies to a filter change within the current News visit.
  useLayoutEffect(() => {
    setSwitchDirection(0);
  }, [activeSection]);

  const prefetchTopic = useCallback(
    (topic: TopicFilter) => {
      const { connection } = navigator as Navigator & { connection?: { saveData?: boolean } };
      if (!mountedRef.current || document.hidden || connection?.saveData) return;
      for (const key of sliceKeys(topic === 'ipo' ? 'ipo' : activeSort, topic)) {
        if (!slicesRef.current[key].attempted) {
          void ensureSlice(key, { quiet: true });
        }
      }
    },
    [activeSort, ensureSlice],
  );

  // Load news on section entry. Filter changes are handled by navigateView.
  useEffect(() => {
    if (activeSection !== 'news') return;
    let cancelled = false;

    const bootstrap = async () => {
      const feed = activeFeed;
      const topic = activeTopic;
      setStatus('loading');
      const ok = await ensureViewData(feed, topic);
      if (
        cancelled ||
        !mountedRef.current ||
        activeViewKeyRef.current !== `${feed}:${topic}`
      ) {
        return;
      }

      const resolved = resolveViewState(feed, topic, slicesRef.current);
      const ready = isViewReady(feed, topic, slicesRef.current);
      setStatus(ready ? (ok || !resolved.hasError ? 'success' : 'error') : 'loading');

      if (ready && !prefersReducedMotion() && !initialEntryStartedRef.current) {
        initialEntryStartedRef.current = true;
        setSwitchDirection(0);
        setAnimateHeaderOnSwitch(false);
        setSwitchPhase('entering');
        enterTimerRef.current = window.setTimeout(() => {
          if (mountedRef.current) setSwitchPhase('idle');
        }, ENTER_DURATION_MS);
      }
    };

    void bootstrap();

    return () => {
      cancelled = true;
    };
    // Capture the selected feed only when entering News.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSection]);

  // Periodic background refresh every 5 minutes
  useEffect(() => {
    if (activeSection !== 'news') return;
    const refresh = () => {
      if (!document.hidden) void refreshActiveView({ force: true, background: true });
    };
    const refreshIfVisible = () => {
      if (!document.hidden) void refreshActiveView({ background: true });
    };
    const intervalId = window.setInterval(refresh, SLICE_TTL_MS);
    document.addEventListener('visibilitychange', refreshIfVisible);
    window.addEventListener('online', refreshIfVisible);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', refreshIfVisible);
      window.removeEventListener('online', refreshIfVisible);
    };
  }, [activeSection, refreshActiveView]);

  const enterNewView = useCallback(
    (nextFeed: PrimaryFeed, nextTopic: TopicFilter, token: number, animate: boolean) => {
      if (!mountedRef.current || transitionTokenRef.current !== token) return;
      clearTransitionTimers();

      const resolved = resolveViewState(nextFeed, nextTopic, slicesRef.current);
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
    [clearTransitionTimers],
  );

  const navigateView = useCallback(
    (nextFeed: PrimaryFeed, nextTopic: TopicFilter) => {
      if (nextFeed === activeFeed && nextTopic === activeTopic) return;

      const prevIdx = TOPIC_FILTERS.findIndex(([key]) => key === activeTopic);
      const nextIdx = TOPIC_FILTERS.findIndex(([key]) => key === nextTopic);
      const forward = nextTopic === activeTopic ? nextFeed === 'latest' : nextIdx > prevIdx;

      const headerChanged = nextTopic !== displayedViewRef.current.topic;
      if (nextFeed !== 'ipo') setActiveSort(nextFeed);
      if (nextTopic !== activeTopic) {
        setDepartment('');
        setPdfOnly(false);
        setUrgentOnly(false);
      }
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

      setSwitchDirection(forward ? 1 : -1);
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

  useEffect(() => {
    const onPopState = () => {
      const route = parseRoute(window.location);
      setActiveSection(route.section);
      if (route.section === 'news') {
        navigateView(route.feed, route.topic);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [navigateView]);

  const handleSectionChange = useCallback(
    (nextSection: AppSection) => {
      if (nextSection === activeSection) return;
      setActiveSection(nextSection);
      window.history.pushState(
        {},
        '',
        nextSection === 'reports' ? '/reports' : buildNewsUrl(activeFeed, activeTopic),
      );
    },
    [activeSection, activeFeed, activeTopic],
  );

  // If skeletons appeared during a slow load and the fetch just finished, crossfade into stories
  useEffect(() => {
    if (
      activeViewKeyRef.current === `${displayedView.feed}:${displayedView.topic}` &&
      isViewReady(displayedView.feed, displayedView.topic, slices)
    ) {
      const resolved = resolveViewState(displayedView.feed, displayedView.topic, slices);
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
  }, [displayedView, slices, status]);

  const handleTopicChange = (nextTopic: TopicFilter) => {
    navigateView(nextTopic === 'ipo' ? 'ipo' : activeSort, nextTopic);
  };

  const handleLoadMore = async () => {
    if (loadingMore) return;
    const keys = sliceKeys(displayedView.feed, displayedView.topic);
    setLoadingMore(true);
    try {
      await Promise.all(keys.map(async (key) => {
        const current = slicesRef.current;
        if (key === 'ipo' && displayedView.topic === 'all' &&
            current.gov.stories.length && current.ipo.stories.length > current.gov.stories.length / 4) return;
        const { cursor } = current[key];
        if (!cursor) return;
        try {
          const result = await fetchPage(key, cursor);
          // A simultaneous refresh may have replaced the page we were extending.
          if (!mountedRef.current || slicesRef.current[key].cursor !== cursor) return;
          updateSlices((prev) => ({
            ...prev,
            [key]: {
              ...prev[key],
              stories: dedupeStories([...prev[key].stories, ...result.stories]),
              cursor: result.cursor,
              paged: true,
              stale: prev[key].stale || result.stale,
            },
          }));
        } catch (error) {
          console.error(`Unable to load more ${key} stories:`, error);
        }
      }));
    } finally {
      if (mountedRef.current) setLoadingMore(false);
    }
  };

  const toggleOpenStory = useCallback((key: string) => {
    setOpenKeys((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const {
    listRef: sectionListRef,
    setButtonRef: setSectionButtonRef,
    pill: sectionPill,
  } = useSlidingPill(activeSection);

  const resolvedDisplayed = useMemo(
    () => resolveViewState(displayedView.feed, displayedView.topic, slices),
    [displayedView.feed, displayedView.topic, slices],
  );

  const searchMatches = searchState.query === trimmedQuery;
  const searchPending =
    serverSearchActive && (!searchMatches || searchState.status === 'loading');
  const searchFailed =
    serverSearchActive && searchMatches && searchState.status === 'error';

  const visibleStories = useMemo(() => {
    let base = resolvedDisplayed.stories;
    if (serverSearchActive) {
      base = searchMatches && searchState.status === 'success' ? searchState.stories : [];
      if (subject) base = sortStories(base.filter(item => item.tags?.includes(subject)), displayedView.feed);
    } else if (department || needsDirectory) {
      base = sortStories(subjectStories, displayedView.feed);
      if (department) base = base.filter(item => item.source === department);
    }
    if (urgentOnly) base = base.filter(item => item.tags?.includes('urgent'));
    if (pdfOnly) base = base.filter(story => story.pdfs?.length);
    if (serverSearchActive) return base;
    const needle = trimmedQuery.toLocaleLowerCase();
    if (!needle) return base;

    return base.filter((story) =>
      `${story.title} ${story.titleEn ?? ''} ${story.content} ${story.source} ${story.categoryLabel}`
        .toLocaleLowerCase()
        .includes(needle),
    );
  }, [
    serverSearchActive, searchMatches, searchState, trimmedQuery, resolvedDisplayed.stories,
    department, subject, subjectStories, displayedView.feed, pdfOnly, urgentOnly, needsDirectory,
  ]);

  // Pre-expand the first story once per Top or IPO view (matching Folio design demo)
  useEffect(() => {
    if (serverSearchActive) return;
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

  const sourceGroup =
    activeSection === 'reports'
      ? 'reports'
      : displayedView.feed === 'ipo' || displayedView.topic === 'ipo'
        ? 'ipo'
        : 'news';

  const brandLink = (
    <a
      className="folio-brand"
      href="/news"
      onClick={
        activeSection === 'calendar'
          ? undefined
          : (event) => {
              event.preventDefault();
              handleSectionChange('news');
              navigateView('top', 'all');
            }
      }
    >
      <BrandMark />
      <span className="folio-brand-title">Paripatra</span>
    </a>
  );

  if (activeSection === 'calendar') {
    return (
      <main className="calendar-page" lang="en">
        <div className="calendar-page-header">
          {brandLink}
          <a className="nepali-cal-today-btn calendar-back-link" href="/news">
            <ChevronLeft className="ui-icon" aria-hidden="true" />
            Back
          </a>
        </div>
        <NepaliCalendar standalone />
      </main>
    );
  }

  const canLoadMore = !department && !serverSearchActive && resolvedDisplayed.canLoadMore;
  const displayedHasError = serverSearchActive ? searchFailed : !department && resolvedDisplayed.hasError;
  const displayedMeta = TOPIC_META[displayedView.topic];
  const waitingForDirectory = needsDirectory && !directory && !directoryError;
  const isDisplayedReady = serverSearchActive
    ? !searchPending
    : !waitingForDirectory && (Boolean(department) || isViewReady(displayedView.feed, displayedView.topic, slices));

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
  const stageStyle = {
    '--switch-dir': switchDirection,
    animationName: switchPhase === 'entering' && !switchDirection ? 'fadeIn' : undefined,
  } as React.CSSProperties;

  return (
    <div className="folio-page">
      <a className="skip-link" href="#feed-content">
        Skip to briefings
      </a>

      <main className="folio-main">
        <div className="folio-canvas">
          {/* Slim Top Bar */}
          <div className="folio-topbar">
            {brandLink}

            <nav aria-label="Sections">
              <div
                ref={sectionListRef}
                role="tablist"
                aria-label="App sections"
                className={`pill-tablist${sectionPill.ready ? ' has-indicator' : ''}`}
                onKeyDown={(event: React.KeyboardEvent<HTMLDivElement>) => {
                  const idx = SECTIONS.findIndex(([key]) => key === activeSection);
                  let nextIdx = idx;
                  if (event.key === 'ArrowRight') nextIdx = (idx + 1) % SECTIONS.length;
                  else if (event.key === 'ArrowLeft')
                    nextIdx = (idx - 1 + SECTIONS.length) % SECTIONS.length;
                  else if (event.key === 'Home') nextIdx = 0;
                  else if (event.key === 'End') nextIdx = SECTIONS.length - 1;
                  else return;

                  event.preventDefault();
                  const nextKey = SECTIONS[nextIdx][0];
                  handleSectionChange(nextKey);
                  document.getElementById(`section-tab-${nextKey}`)?.focus();
                }}
              >
                <span
                  aria-hidden="true"
                  className={`pill-indicator${sectionPill.ready ? ' is-ready' : ''}${
                    sectionPill.animated ? ' is-animated' : ''
                  }`}
                  style={{
                    width: `${sectionPill.width}px`,
                    height: `${sectionPill.height}px`,
                    transform: `translate3d(${sectionPill.left}px, ${sectionPill.top}px, 0)`,
                  }}
                />
                {SECTIONS.map(([key, label]) => {
                  const selected = activeSection === key;
                  return (
                    <button
                      key={key}
                      ref={setSectionButtonRef(key)}
                      id={`section-tab-${key}`}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      aria-controls="feed-content"
                      tabIndex={selected ? 0 : -1}
                      className={`feed-tab${selected ? ' is-active' : ''}`}
                      onClick={() => handleSectionChange(key)}
                    >
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
            </nav>

            <div className="topbar-utilities">
              <a className="story-action-link" href="/map">Map</a>
              <a className="story-action-link" href="/tools">Tools</a>
              <InstallApp />
              <div className="calendar-controls">
                <NepaliCalendar />
                <button
                  type="button"
                  className="icon-circle-btn"
                  aria-label={theme === 'dark' ? 'Toggle light reader mode' : 'Toggle dark reader mode'}
                  title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                  onClick={toggleTheme}
                >
                  {theme === 'dark' ? (
                    <Sun className="ui-icon" aria-hidden="true" />
                  ) : (
                    <Moon className="ui-icon" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>
          </div>

          <div
            key={activeSection}
            id="feed-content"
            role="tabpanel"
            aria-labelledby={`section-tab-${activeSection}`}
            className="section-view"
          >
            {activeSection === 'reports' ? (
              <section className="folio-canvas" style={{ width: '100%' }} aria-labelledby="reports-heading">
                <header className="folio-header">
                  <h1 id="reports-heading" className="folio-heading">Reports</h1>
                  <p className="folio-subheading">Official publications from Nepal.</p>
                </header>
                <React.Suspense fallback={<ReportsLoader />}>
                  <ReportsSection />
                </React.Suspense>
              </section>
            ) : (
              <>
                <header className="folio-header">
                  <div
                    key={displayedView.topic}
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
                </header>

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
                      placeholder={supportsServerSearch ? 'Search all official notices…' : 'Search headlines or sources…'}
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
                  <div className="feed-controls">
                    <TopicFilterBar
                      options={topicOptions}
                      activeTopic={activeTopic}
                      onSelectTopic={handleTopicChange}
                      onPrefetchTopic={prefetchTopic}
                    />
                    {(activeTopic === 'all' || activeTopic === 'government' || isNewsSubject(activeTopic)) && (
                      <>
                        <div className="feed-sort report-filter">
                          <label id="department-label" htmlFor="department">Department</label>
                          <FeedSelect<string>
                            id="department"
                            searchPlaceholder="Search departments…"
                            value={department}
                            options={[['', 'All departments'], ...departments]}
                            onOpen={() => void loadDirectory()}
                            onChange={setDepartment}
                          />
                        </div>
                        {directoryError && (
                          <button type="button" onClick={() => void loadDirectory()}>Retry loading departments</button>
                        )}
                        {(frequent.includes('urgent') || urgentOnly) && (
                          <label className="feed-sort">
                            <input type="checkbox" checked={urgentOnly} onChange={event => setUrgentOnly(event.target.checked)} />
                            <span>Urgent</span>
                          </label>
                        )}
                        <label className="feed-sort">
                          <input type="checkbox" checked={pdfOnly} onChange={event => setPdfOnly(event.target.checked)} />
                          <span>With PDF</span>
                        </label>
                      </>
                    )}
                    {TOPIC_META[activeTopic].sortable && (
                      <div className="feed-sort">
                        <label id="sort-label" htmlFor="sort">
                          Sort by
                        </label>
                        <FeedSelect
                          id="sort"
                          options={SORT_OPTIONS}
                          value={activeSort}
                          onChange={(sort) => navigateView(sort, activeTopic)}
                        />
                      </div>
                    )}
                  </div>
                </div>

                {/* Feed Panel */}
                <section
                  ref={feedPanelRef}
                  id="headlines"
                  aria-labelledby="feed-heading"
                  aria-busy={
                    status === 'loading' || switchPhase === 'holding' || !isDisplayedReady
                  }
                  className="feed-panel"
                  style={panelMinHeight !== null ? { minHeight: `${panelMinHeight}px` } : undefined}
                >
                  <div
                    key={`${displayedView.feed}:${displayedView.topic}`}
                    className={`feed-stage${stagePhaseClass}`}
                    style={stageStyle}
                  >
                    {!serverSearchActive && resolvedDisplayed.stale && (
                      <p className="folio-subheading" role="status">
                        Showing saved headlines. Recent updates may be missing.
                      </p>
                    )}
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
                      displayedHasError &&
                      visibleStories.length === 0 && (
                        <div className="folio-error-state" role="alert">
                          <span>
                            {serverSearchActive
                              ? 'Unable to search official notices right now.'
                              : displayedView.topic === 'loksewa'
                                ? 'The Public Service Commission feed is currently unavailable.'
                                : displayedView.feed === 'ipo' || displayedView.topic === 'ipo'
                                  ? 'Unable to reach the Sharesansar IPO/FPO feed right now.'
                                  : 'Unable to reach the official updates feed right now.'}
                          </span>
                          <button
                            type="button"
                            className="folio-retry-btn"
                            onClick={() => {
                              if (serverSearchActive) {
                                searchNowRef.current = true;
                                setSearchState(EMPTY_SEARCH_STATE);
                                setSearchAttempt((attempt) => attempt + 1);
                              } else {
                                void refreshActiveView({ force: true });
                              }
                            }}
                          >
                            <RefreshCw className="ui-icon" aria-hidden="true" />
                            <span>Try again</span>
                          </button>
                        </div>
                      )}

                    {isDisplayedReady &&
                      !displayedHasError &&
                      visibleStories.length === 0 && (
                        <div className="folio-empty-state">
                          <FileText className="ui-icon" aria-hidden="true" />
                          <p className="folio-empty-title">No headlines found</p>
                          <p className="folio-empty-desc">
                            {serverSearchActive
                              ? `No official notices match “${trimmedQuery}”. Try a different keyword.`
                              : query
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
                        onToggleOpen={toggleOpenStory}
                      />
                    ))}

                    {(visibleStories.length > 0 || needsDirectory) && canLoadMore && (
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

                    {visibleStories.length > 0 && !canLoadMore && !serverSearchActive && (
                      <div className="feed-end">
                        <span />
                        ALL CAUGHT UP
                        <span />
                      </div>
                    )}
                  </div>
                </section>
              </>
            )}
          </div>

          <footer className="folio-footer">
            {/* Translators can replace text nodes between links. Remount the source
                group when its contents change so React removes the intact span. */}
            <span
              key={sourceGroup}
              className="folio-footer-sources"
            >
              {sourceGroup === 'reports' ? (
                'Reports from NRB, the Ministry of Finance and NSO'
              ) : sourceGroup === 'ipo' ? (
                <>
                  Source:{' '}
                  <a href={SHARESANSAR_IPO_URL} target="_blank" rel="noreferrer">
                    Sharesansar IPO/FPO coverage
                  </a>
                </>
              ) : (
                <>
                  Sources:{' '}
                  <a href={OFFICIAL_PORTAL_URL} target="_blank" rel="noreferrer">
                    nepal.gov.np
                  </a>
                  {' & '}
                  <a href={SHARESANSAR_IPO_URL} target="_blank" rel="noreferrer">
                    Sharesansar
                  </a>
                </>
              )}
            </span>
            <div className="folio-footer-links">
              <a href="https://github.com/sandeshx2/paripatra" target="_blank" rel="noreferrer">
                GitHub
              </a>
              <a href="/faq">FAQ</a>
              {activeSection === 'news' && (
                <a href={externalFeedUrl} target="_blank" rel="noreferrer">
                  Open original feed
                </a>
              )}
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
              behavior: prefersReducedMotion() ? 'instant' : 'smooth',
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

// Static hosts and previously cached app shells may still open old feed links.
if (window.location.pathname === '/') {
  window.history.replaceState(window.history.state, '', '/news' + window.location.search + window.location.hash);
}

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Missing #root mount point');
// Capture `beforeinstallprompt` before first render (it fires once, around
// page load) and register the service worker (production builds only).
initInstallCapture();
registerServiceWorker();
createRoot(rootElement).render(<App />);

// Keep local performance marks in development. Production builds without
// a collector can omit the observer and its idle callback entirely.
const vitalsEndpoint = import.meta.env.VITE_WEB_VITALS_ENDPOINT;
if (import.meta.env.DEV || vitalsEndpoint) {
  const collectVitals = () => startWebVitals(vitalsEndpoint);
  if ('requestIdleCallback' in window) requestIdleCallback(collectVitals, { timeout: 2000 });
  else setTimeout(collectVitals, 1500);
}
