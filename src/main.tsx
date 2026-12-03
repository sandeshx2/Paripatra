import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { StoryAccordion } from './components/StoryAccordion';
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
import './styles.css';

const UPDATES_URL = '/api/updates';
const LOKSEWA_URL = '/api/loksewa';
const IPO_URL = '/api/ipo';
const OFFICIAL_PORTAL_URL = 'https://nepal.gov.np';
const SHARESANSAR_IPO_URL = 'https://www.sharesansar.com/category/ipo-fpo-news';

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
  ['ipo', 'IPO'],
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

function App() {
  const initialRoute = useMemo(() => getInitialRouteState(), []);
  const [activeFeed, setActiveFeed] = useState<PrimaryFeed>(initialRoute.feed);
  const [activeTopic, setActiveTopic] = useState<TopicFilter>(initialRoute.topic);

  const [govStories, setGovStories] = useState<StoryItem[]>([]);
  const [govCursor, setGovCursor] = useState<string | null>(null);

  const [ipoStories, setIpoStories] = useState<StoryItem[]>([]);
  const [ipoCursor, setIpoCursor] = useState<string | null>(null);

  const [loksewaPage, setLoksewaPage] = useState(1);
  const [hasMoreLoksewa, setHasMoreLoksewa] = useState(false);

  const [streamStories, setStreamStories] = useState<StoryItem[]>([]);

  const [status, setStatus] = useState<FeedStatus>('loading');
  const [loadingMore, setLoadingMore] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [query, setQuery] = useState('');

  const [savedStories, setSavedStories] = useState<StoryItem[]>(() => loadSavedStories());
  const [openKeys, setOpenKeys] = useState<Set<string>>(() => new Set());
  const [showScrollTop, setShowScrollTop] = useState(false);
  const autoOpenedViewsRef = useRef<Set<string>>(new Set());
  const activeViewKeyRef = useRef(`${initialRoute.feed}:${initialRoute.topic}`);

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
    activeViewKeyRef.current = `${activeFeed}:${activeTopic}`;
  }, [activeFeed, activeTopic]);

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
    async ({
      department,
      cursor,
      signal,
    }: {
      department?: string;
      cursor?: string | null;
      signal?: AbortSignal;
    }) => {
      const params = new URLSearchParams();
      if (department) params.set('department', department);
      if (cursor) params.set('cursor', cursor);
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
    },
    [],
  );

  const fetchIpoSlice = useCallback(
    async ({ cursor, signal }: { cursor?: string | null; signal?: AbortSignal }) => {
      const params = new URLSearchParams();
      if (cursor) params.set('cursor', cursor);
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
    },
    [],
  );

  const fetchLoksewaSlice = useCallback(
    async ({ page, signal }: { page: number; signal?: AbortSignal }) => {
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
    },
    [],
  );

  const loadActiveFeed = useCallback(
    async ({ signal, background = false }: { signal?: AbortSignal; background?: boolean } = {}) => {
      if (activeFeed === 'saved') {
        setStatus('success');
        return;
      }

      setStatus((current) =>
        background || current === 'success' ? 'refreshing' : 'loading',
      );

      try {
        if (activeFeed === 'ipo' || activeTopic === 'ipo') {
          const ipoResult = await fetchIpoSlice({ signal });
          if (signal?.aborted) return;
          setIpoStories(ipoResult.stories);
          setIpoCursor(ipoResult.nextCursor);
          setStreamStories(ipoResult.stories);
          setLastUpdated(new Date());
          setStatus('success');
          return;
        }

        if (activeTopic === 'loksewa') {
          const loksewaResult = await fetchLoksewaSlice({ page: 1, signal });
          if (signal?.aborted) return;
          setLoksewaPage(1);
          setHasMoreLoksewa(loksewaResult.hasMore);
          setStreamStories(loksewaResult.stories);
          setLastUpdated(new Date());
          setStatus('success');
          return;
        }

        if (activeTopic === 'tender') {
          const tenderResult = await fetchUpdatesSlice({ department: 'Tender', signal });
          if (signal?.aborted) return;
          setGovStories(tenderResult.stories);
          setGovCursor(tenderResult.nextCursor);
          setStreamStories(
            sortStories(
              tenderResult.stories.filter((story) => story.topic === 'tender'),
              activeFeed,
            ),
          );
          setLastUpdated(new Date());
          setStatus('success');
          return;
        }

        if (activeTopic === 'government') {
          const govResult = await fetchUpdatesSlice({ signal });
          if (signal?.aborted) return;
          setGovStories(govResult.stories);
          setGovCursor(govResult.nextCursor);
          setStreamStories(
            sortStories(
              govResult.stories.filter((story) => story.topic === 'government'),
              activeFeed,
            ),
          );
          setLastUpdated(new Date());
          setStatus('success');
          return;
        }

        // 'all' view for Top and Latest combines official updates + IPO feed
        const [govSettled, ipoSettled] = await Promise.allSettled([
          fetchUpdatesSlice({ signal }),
          fetchIpoSlice({ signal }),
        ]);

        if (signal?.aborted) return;

        let anySuccess = false;
        const combined: StoryItem[] = [];
        if (govSettled.status === 'fulfilled') {
          setGovStories(govSettled.value.stories);
          setGovCursor(govSettled.value.nextCursor);
          combined.push(...govSettled.value.stories);
          anySuccess = true;
        }
        if (ipoSettled.status === 'fulfilled') {
          setIpoStories(ipoSettled.value.stories);
          setIpoCursor(ipoSettled.value.nextCursor);
          combined.push(...ipoSettled.value.stories);
          anySuccess = true;
        }

        if (!anySuccess) {
          throw new Error('Both upstream feeds failed');
        }
        setStreamStories(sortStories(dedupeStories(combined), activeFeed));
        setLastUpdated(new Date());
        setStatus('success');
      } catch (error) {
        if (signal?.aborted) return;
        console.error('Unable to load Gews feed:', error);
        setStatus('error');
      }
    },
    [
      activeFeed,
      activeTopic,
      fetchIpoSlice,
      fetchLoksewaSlice,
      fetchUpdatesSlice,
    ],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadActiveFeed({ signal: controller.signal });
    if (activeFeed === 'saved') return () => controller.abort();
    const intervalId = window.setInterval(
      () => void loadActiveFeed({ signal: controller.signal, background: true }),
      5 * 60 * 1000,
    );
    return () => {
      window.clearInterval(intervalId);
      controller.abort();
    };
  }, [activeFeed, activeTopic, loadActiveFeed]);

  const handleFeedChange = (nextFeed: PrimaryFeed) => {
    if (nextFeed === activeFeed) return;
    if (nextFeed !== 'saved') setStreamStories([]);
    setActiveFeed(nextFeed);
    syncUrlParams(nextFeed, activeTopic);
  };

  const handleTopicChange = (nextTopic: TopicFilter) => {
    if (nextTopic === activeTopic) return;
    setStreamStories([]);
    setActiveTopic(nextTopic);
    syncUrlParams(activeFeed, nextTopic);
  };

  const handleLoadMore = async () => {
    if (loadingMore) return;
    const requestViewKey = `${activeFeed}:${activeTopic}`;
    setLoadingMore(true);
    try {
      if (activeFeed === 'ipo' || activeTopic === 'ipo') {
        if (!ipoCursor) return;
        const result = await fetchIpoSlice({ cursor: ipoCursor });
        if (activeViewKeyRef.current !== requestViewKey) return;
        setIpoStories((current) => appendUniqueStories(current, result.stories));
        setIpoCursor(result.nextCursor);
        setStreamStories((current) => appendUniqueStories(current, result.stories));
        return;
      }

      if (activeTopic === 'loksewa') {
        if (!hasMoreLoksewa) return;
        const nextPage = loksewaPage + 1;
        const result = await fetchLoksewaSlice({ page: nextPage });
        if (activeViewKeyRef.current !== requestViewKey) return;
        setLoksewaPage(nextPage);
        setHasMoreLoksewa(result.hasMore);
        setStreamStories((current) => appendUniqueStories(current, result.stories));
        return;
      }

      if (activeTopic === 'tender' || activeTopic === 'government') {
        if (!govCursor) return;
        const result = await fetchUpdatesSlice({
          department: activeTopic === 'tender' ? 'Tender' : undefined,
          cursor: govCursor,
        });
        if (activeViewKeyRef.current !== requestViewKey) return;
        setGovStories((current) => appendUniqueStories(current, result.stories));
        setGovCursor(result.nextCursor);
        const batch = sortStories(
          result.stories.filter((story) => story.topic === activeTopic),
          activeFeed,
        );
        setStreamStories((current) => appendUniqueStories(current, batch));
        return;
      }

      const [govSettled, ipoSettled] = await Promise.allSettled([
        govCursor ? fetchUpdatesSlice({ cursor: govCursor }) : Promise.resolve(null),
        ipoCursor ? fetchIpoSlice({ cursor: ipoCursor }) : Promise.resolve(null),
      ]);
      if (activeViewKeyRef.current !== requestViewKey) return;

      const batch: StoryItem[] = [];
      if (govSettled.status === 'fulfilled' && govSettled.value) {
        const govValue = govSettled.value;
        setGovStories((current) => appendUniqueStories(current, govValue.stories));
        setGovCursor(govValue.nextCursor);
        batch.push(...govValue.stories);
      }
      if (ipoSettled.status === 'fulfilled' && ipoSettled.value) {
        const ipoValue = ipoSettled.value;
        setIpoStories((current) => appendUniqueStories(current, ipoValue.stories));
        setIpoCursor(ipoValue.nextCursor);
        batch.push(...ipoValue.stories);
      }
      if (batch.length > 0) {
        setStreamStories((current) =>
          appendUniqueStories(current, sortStories(dedupeStories(batch), activeFeed)),
        );
      }
    } catch (error) {
      console.error('Unable to load more stories:', error);
    } finally {
      setLoadingMore(false);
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
    () => dedupeStories([...govStories, ...ipoStories]).length,
    [govStories, ipoStories],
  );

  const visibleStories = useMemo(() => {
    const base = activeFeed === 'saved' ? savedStories : streamStories;
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return base;

    return base.filter((story) =>
      `${story.title} ${story.titleEn ?? ''} ${story.content} ${story.source} ${story.categoryLabel}`
        .toLocaleLowerCase()
        .includes(needle),
    );
  }, [activeFeed, query, savedStories, streamStories]);

  // Pre-expand the first story once per Top or IPO view (matching Folio design demo)
  useEffect(() => {
    if (activeFeed !== 'top' && activeFeed !== 'ipo') return;
    if (visibleStories.length === 0) return;
    const viewKey = `${activeFeed}:${activeTopic}`;
    if (autoOpenedViewsRef.current.has(viewKey)) return;
    autoOpenedViewsRef.current.add(viewKey);
    const firstKey = visibleStories[0].key;
    setOpenKeys((current) => {
      if (current.has(firstKey)) return current;
      const next = new Set(current);
      next.add(firstKey);
      return next;
    });
  }, [activeFeed, activeTopic, visibleStories]);

  const canLoadMore = useMemo(() => {
    if (activeFeed === 'saved') return false;
    if (activeFeed === 'ipo' || activeTopic === 'ipo') return Boolean(ipoCursor);
    if (activeTopic === 'loksewa') return hasMoreLoksewa;
    if (activeTopic === 'tender' || activeTopic === 'government') return Boolean(govCursor);
    return Boolean(govCursor || ipoCursor);
  }, [activeFeed, activeTopic, govCursor, hasMoreLoksewa, ipoCursor]);

  const meta = FEED_META[activeFeed];

  const editionTimeText = useMemo(() => {
    if (status === 'error' && !lastUpdated) return 'Offline';
    if (!lastUpdated) return 'Connecting…';
    const time = lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return `Updated ${time}`;
  }, [lastUpdated, status]);

  const externalFeedUrl =
    activeFeed === 'ipo' || activeTopic === 'ipo'
      ? SHARESANSAR_IPO_URL
      : `${OFFICIAL_PORTAL_URL}/updates`;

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
                handleFeedChange('top');
                handleTopicChange('all');
              }}
            >
              <span className="folio-brand-mark" aria-hidden="true" />
              <span className="folio-brand-title">Gews</span>
            </a>

            <nav aria-label="Primary feeds">
              <div
                role="tablist"
                aria-label="News feeds"
                className="pill-tablist"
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
                {PRIMARY_TABS.map(([key, label]) => {
                  const selected = activeFeed === key;
                  return (
                    <button
                      key={key}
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
                              ? ipoStories.length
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
              <button
                type="button"
                className="icon-circle-btn"
                aria-label="Refresh headlines"
                title="Refresh headlines"
                disabled={status === 'loading' || status === 'refreshing'}
                onClick={() => void loadActiveFeed({ background: true })}
              >
                <span
                  className={`material-symbols-outlined${
                    status === 'refreshing' || status === 'loading' ? ' spin' : ''
                  }`}
                  aria-hidden="true"
                >
                  refresh
                </span>
              </button>
              <button
                type="button"
                className="icon-circle-btn"
                aria-label={theme === 'dark' ? 'Toggle light reader mode' : 'Toggle dark reader mode'}
                title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                onClick={() => setTheme((current) => (current === 'dark' ? 'light' : 'dark'))}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  {theme === 'dark' ? 'light_mode' : 'dark_mode'}
                </span>
              </button>
            </div>
          </div>

          {/* Canvas Header + Topic Sub-Filter */}
          <header className="folio-header">
            <div className="folio-header-copy">
              <h1 id="feed-heading" className="folio-heading">
                {meta.heading}
              </h1>
              <p id="feed-subheading" className="folio-subheading">
                {meta.subheading}
              </p>
            </div>

            {meta.showFilters && (
              <div className="topic-filter-wrap">
                <div
                  role="tablist"
                  aria-label="Filter headlines by topic"
                  className="pill-tablist"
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
                    handleTopicChange(nextTopic);
                    document.getElementById(`topic-tab-${nextTopic}`)?.focus();
                  }}
                >
                  {TOPIC_FILTERS.map(([topicKey, topicLabel]) => {
                    const selected = activeTopic === topicKey;
                    return (
                      <button
                        key={topicKey}
                        id={`topic-tab-${topicKey}`}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        tabIndex={selected ? 0 : -1}
                        className={`topic-filter-btn${selected ? ' is-active' : ''}`}
                        onClick={() => handleTopicChange(topicKey)}
                      >
                        {topicLabel}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </header>

          {/* Quiet Search Row */}
          <div className="folio-search-row">
            <label className="search-field">
              <span className="material-symbols-outlined" aria-hidden="true">
                search
              </span>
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
            id={`panel-${activeFeed}`}
            role="tabpanel"
            aria-labelledby={`tab-${activeFeed}`}
            aria-busy={status === 'loading'}
            className="feed-panel"
          >
            <div id="feed-content" />

            {status === 'loading' && visibleStories.length === 0 && (
              <>
                {[0, 1, 2, 3].map((slot) => (
                  <div key={slot} className="story-skeleton" aria-hidden="true">
                    <div className="skeleton-line is-short" />
                    <div className="skeleton-line is-wide" />
                  </div>
                ))}
              </>
            )}

            {status === 'error' && visibleStories.length === 0 && activeFeed !== 'saved' && (
              <div className="folio-error-state" role="alert">
                <span>
                  {activeTopic === 'loksewa'
                    ? 'The Public Service Commission feed is currently unavailable.'
                    : activeFeed === 'ipo' || activeTopic === 'ipo'
                      ? 'Unable to reach the Sharesansar IPO/FPO feed right now.'
                      : 'Unable to reach the official updates feed right now.'}
                </span>
                <button
                  type="button"
                  className="folio-retry-btn"
                  onClick={() => void loadActiveFeed()}
                >
                  <span className="material-symbols-outlined" aria-hidden="true">
                    refresh
                  </span>
                  <span>Try again</span>
                </button>
              </div>
            )}

            {activeFeed === 'saved' && visibleStories.length === 0 && (
              <div className="folio-empty-state">
                <span className="material-symbols-outlined" aria-hidden="true">
                  bookmark_border
                </span>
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

            {activeFeed !== 'saved' &&
              status !== 'loading' &&
              status !== 'error' &&
              visibleStories.length === 0 && (
                <div className="folio-empty-state">
                  <span className="material-symbols-outlined" aria-hidden="true">
                    article
                  </span>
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
                  <span
                    className={`material-symbols-outlined${loadingMore ? ' spin' : ''}`}
                    aria-hidden="true"
                  >
                    {loadingMore ? 'progress_activity' : 'expand_more'}
                  </span>
                </button>
              </div>
            )}

            {visibleStories.length > 0 && !canLoadMore && activeFeed !== 'saved' && (
              <div className="feed-end">
                <span />
                ALL CAUGHT UP
                <span />
              </div>
            )}
          </section>

          <footer className="folio-footer">
            <span>
              {activeFeed === 'ipo' || activeTopic === 'ipo'
                ? 'Source: Sharesansar IPO/FPO coverage'
                : 'Sources: nepal.gov.np & Sharesansar'}
            </span>
            <div className="folio-footer-links">
              <a href={externalFeedUrl} target="_blank" rel="noreferrer">
                <span>Open original feed</span>
                <span className="material-symbols-outlined" aria-hidden="true">
                  arrow_outward
                </span>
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
          <span className="material-symbols-outlined" aria-hidden="true">
            arrow_upward
          </span>
          <span>Top</span>
        </button>
      )}
    </div>
  );
}

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Missing #root mount point');
createRoot(rootElement).render(<App />);
