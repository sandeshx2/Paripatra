import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { classifyNotice } from '../server/news-topics.ts';
import { fetchOfficialFeed } from '../server/proxy.ts';

// The portal only serves ten general updates per cursor. Save enough public
// fields for the reader, never profiles, comments, voter IDs or upstream tags.
function topicNotice(item) {
  if (item?.status !== 'APPROVED' || !item.id || !item.title) return;
  const { id, title, titleEn, createdAt, publishedDate } = item;
  const department = item.author?.department;
  const notice = { id, title, titleEn, createdAt, publishedDate, author: { department } };
  if (!classifyNotice(notice).tags?.some(tag => tag !== 'urgent')) return;
  if (item.likes?.length) notice.likesCount = item.likes.length;
  if (item.attachments?.length) {
    notice.attachments = item.attachments.map(({ id, filename, mimeType }) => ({ id, filename, mimeType }));
  }
  return notice;
}

const MIN_ARCHIVE_RATIO = 0.5;

async function loadTopicPage(load, cursor, retries, retryDelayMs) {
  for (let attempt = 0; ; attempt += 1) {
    const result = await load(cursor);
    if (result.status !== 200) throw Error('Portal returned HTTP ' + result.status);
    if (result.noStore) return { noStore: true, items: [], nextCursor: null };
    const data = JSON.parse(result.body);
    const items = Array.isArray(data) ? data : data?.items;
    if (Array.isArray(items) && items.length) {
      return { noStore: false, items, nextCursor: Array.isArray(data) ? null : data.nextCursor };
    }
    if (attempt >= retries) {
      throw Error(cursor ? 'Empty portal page' : 'Empty portal feed');
    }
    if (retryDelayMs > 0) await delay(retryDelayMs);
  }
}

async function collectTopicSnapshot(previous, load, existing = previous, options = {}) {
  const { retries = 1, retryDelayMs = 0 } = options;
  const known = new Set(previous.map(row => row.id));
  const seen = new Set();
  const cursors = new Set();
  const rows = [];
  let cursor;
  do {
    const page = await loadTopicPage(load, cursor, retries, retryDelayMs);
    if (page.noStore) return { rows: [], noStore: true };
    const { items } = page;
    for (const item of items) {
      if (!item?.id || seen.has(item.id)) continue;
      seen.add(item.id);
      const row = topicNotice(item);
      if (row) rows.push(row);
    }
    // Incremental runs replace the entire overlapping page, including edits.
    if (items.some(item => known.has(item?.id))) {
      return { rows: rows.concat(previous.filter(row => !seen.has(row.id))), noStore: false };
    }
    cursor = page.nextCursor;
    if (cursor && cursors.has(cursor)) throw Error('Repeated portal cursor');
    cursors.add(cursor);
  } while (cursor);
  if (previous.length) {
    throw Error('Portal feed ended before overlapping saved topic history');
  }
  const truncated = existing.length > 0 && rows.length < Math.ceil(existing.length * MIN_ARCHIVE_RATIO);
  if (truncated) {
    throw Error(`Topic archive unexpectedly truncated (${rows.length} of ${existing.length})`);
  }
  return { rows, noStore: false };
}

export async function collectTopics(previous, load, existing = previous, options = {}) {
  return (await collectTopicSnapshot(previous, load, existing, options)).rows;
}

export async function saveTopics() {
  const file = 'data/topic-news.json';
  const existing = JSON.parse(await readFile(file, 'utf8'));
  // Recheck the whole archive once per day for withdrawals and changed notices.
  const previous = new Date().getUTCHours() < 8 ? [] : existing;
  const deadline = Date.now() + 180_000;
  const load = async cursor => {
    if (Date.now() > deadline) throw Error('Topic collection time limit reached');
    if (cursor) await delay(200);
    return fetchOfficialFeed('updates', cursor ? '?' + new URLSearchParams({ cursor }) : '');
  };
  let result;
  try {
    result = await collectTopicSnapshot(previous, load, existing, { retries: 1, retryDelayMs: 350 });
  } catch (error) {
    // Confirm a sharp full-refresh drop with a second pass so legitimate
    // withdrawals can still propagate without publishing a transient truncation.
    if (!previous.length && /unexpectedly truncated/.test(error.message)) {
      await delay(500);
      const first = await collectTopicSnapshot([], load, [], { retries: 1, retryDelayMs: 350 });
      await delay(500);
      const second = await collectTopicSnapshot([], load, [], { retries: 1, retryDelayMs: 350 });
      if (first.noStore || second.noStore || (first.rows.length > 0 && first.rows.length === second.rows.length)) {
        result = second;
      } else {
        throw error;
      }
    } else {
      throw error;
    }
  }
  await writeFile(file, JSON.stringify(result.rows, null, 2) + '\n');
  console.log(result.rows.length, 'portal notices indexed by topic');
}
