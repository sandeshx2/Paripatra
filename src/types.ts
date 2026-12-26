export type AppSection = 'news' | 'reports' | 'calendar';
export type PrimaryFeed = 'top' | 'latest' | 'ipo';
export type TopicFilter = 'all' | 'government' | 'tender' | 'loksewa' | 'ipo';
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
  attachments?: unknown[];
}

export interface FeedResponse {
  items?: RawFeedItem[];
  nextCursor?: string | null;
}

export interface LoksewaResponse extends FeedResponse {
  notices?: RawFeedItem[];
  hasMore?: boolean;
}

export interface PdfAttachment {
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
  topic: Exclude<TopicFilter, 'all'>;
  timeLabel: string;
  fullDate: string;
  timestamp: number;
  url: string;
  attachmentsCount: number;
  pdfs?: PdfAttachment[];
  likesCount: number;
}
