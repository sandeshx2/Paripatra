export type AppSection = 'news' | 'reports' | 'statistics' | 'calendar';
export type PrimaryFeed = 'top' | 'latest' | 'ipo';
export type StoryTopic = 'government' | 'tender' | 'loksewa' | 'ipo';
export type NewsSubject = 'safety' | 'banking' | 'health' | 'education' | 'transport' | 'energy' | 'tech';
export type TopicFilter = 'all' | NewsSubject | StoryTopic;
export type FeedStatus = 'loading' | 'refreshing' | 'success' | 'error';
export type BadgeVariant = 'policy' | 'ipo' | 'success';

export interface RawFeedItem {
  id?: string;
  uuid?: string;
  title?: string;
  titleEn?: string;
  content?: string;
  status?: string;
  publishedDate?: string;
  createdAt?: string;
  url?: string;
  fileUrl?: string;
  source?: string;
  author?: { department?: string };
  likes?: unknown[];
  likesCount?: number;
  attachments?: unknown[];
  tags?: (NewsSubject | 'urgent')[];
  documents?: { path: string; embedded?: boolean }[];
}

export interface FeedResponse {
  stale?: boolean;
  frequent?: (NewsSubject | 'urgent')[];
  items?: RawFeedItem[];
  nextCursor?: string | null;
}

export interface LoksewaResponse extends FeedResponse {
  notices?: RawFeedItem[];
  hasMore?: boolean;
}

export interface PdfAttachment {
  embedded?: boolean;
  path: string;
  name: string;
}

export interface StoryItem {
  key: string;
  title: string;
  titleEn?: string;
  content: string;
  source: string;
  categoryLabel: string;
  badgeVariant: BadgeVariant;
  topic: StoryTopic;
  timeLabel: string;
  fullDate: string;
  timestamp: number;
  url: string;
  attachmentsCount: number;
  tags?: RawFeedItem['tags'];
  pdfs?: PdfAttachment[];
  likesCount: number;
}
