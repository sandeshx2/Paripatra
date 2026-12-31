import { isNewsSubject } from './news-topics.ts';
import type { AppSection, PrimaryFeed, TopicFilter } from './types';

interface Route {
  section: AppSection;
  feed: PrimaryFeed;
  topic: TopicFilter;
}

export function parseRoute({ pathname, search }: Pick<Location, 'pathname' | 'search'>): Route {
  const path = pathname.replace(/\/+$/, '');
  if (path === '/calendar' || path === '/calander') {
    return { section: 'calendar', feed: 'top', topic: 'all' };
  }
  if (path === '/reports' || path === '/statistics') {
    return { section: path === '/reports' ? 'reports' : 'statistics', feed: 'top', topic: 'all' };
  }

  const params = new URLSearchParams(search);
  if (params.get('feed') === 'ipo') return { section: 'news', feed: 'ipo', topic: 'ipo' };

  const subject = params.get('topic');
  let topic: TopicFilter = 'all';
  if (params.get('feed') === 'loksewa') topic = 'loksewa';
  else if (params.get('department') === 'Tender') topic = 'tender';
  else if (subject === 'government' || isNewsSubject(subject)) topic = subject;

  const sort = params.get('sort');
  const feed = sort === 'latest' || (sort !== 'top' && topic !== 'all') ? 'latest' : 'top';
  return { section: 'news', feed, topic };
}

export function buildNewsUrl(feed: PrimaryFeed, topic: TopicFilter): string {
  if (feed === 'top' && topic === 'all') return '/news';
  if (feed === 'ipo') return '/news?feed=ipo';
  const params = new URLSearchParams({ sort: feed });
  if (topic === 'government' || isNewsSubject(topic)) params.set('topic', topic);
  if (topic === 'tender') params.set('department', 'Tender');
  if (topic === 'loksewa') params.set('feed', 'loksewa');
  return `/news?${params}`;
}
