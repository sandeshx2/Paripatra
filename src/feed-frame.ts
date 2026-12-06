interface FeedItem {
  id?: string;
  uuid?: string;
  title?: string;
  titleEn?: string;
  content?: string;
  author?: { department?: string };
  publishedDate?: string;
  createdAt?: string;
  url?: string;
  fileUrl?: string;
  attachments?: unknown[];
}

interface FeedMessage {
  source?: string;
  items?: FeedItem[];
  filter?: string;
  theme?: string;
}

function getFeedContainer(): HTMLElement {
  const element = document.querySelector<HTMLElement>('.feed');
  if (!element) throw new Error('Missing feed frame container');
  return element;
}

const feed = getFeedContainer();
let cardDateFormatter: Intl.DateTimeFormat | undefined;

function formatCardDate(date: Date): string {
  cardDateFormatter ??= new Intl.DateTimeFormat('en', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  return cardDateFormatter.format(date);
}

function escapeHTML(value: string = ''): string {
  const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return value.replace(/[&<>"']/g, (character) => entities[character] ?? character);
}

function reportHeight(): void {
        requestAnimationFrame(() => parent.postMessage({
          source: 'nepal-feed-frame',
          type: 'height',
          height: Math.ceil(feed.getBoundingClientRect().bottom + 24),
        }, location.origin));
      }

const OPEN_ICON = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M7 17 17 7"/><path d="M7 7h10v10"/></svg>';

function cardMarkup(item: FeedItem, index: number, filter: string, key: string): string {
        const title = escapeHTML(item.title || item.titleEn || 'Untitled update');
        const content = item.content && item.content !== item.title ? String(item.content) : '';
        const department = escapeHTML(item.author?.department || (filter === 'loksewa' ? 'Public Service Commission' : filter === 'tender' ? 'Public Procurement' : 'Government of Nepal'));
        const date = new Date(item.publishedDate || item.createdAt || '');
        const hasDate = !Number.isNaN(date.getTime());
        const formattedDate = hasDate ? formatCardDate(date) : 'Recently posted';
        const dateMarkup = hasDate ? `<time datetime="${date.toISOString()}">${escapeHTML(formattedDate)}</time>` : `<span>${escapeHTML(formattedDate)}</span>`;
        const contentMarkup = content ? `<p class="card-content">${escapeHTML(content)}</p>${content.length > 160 ? '<button class="read-more" type="button" aria-expanded="false">Read more</button>' : ''}` : '';
        const link = item.url || (filter === 'loksewa' && item.fileUrl ? item.fileUrl : `https://nepal.gov.np/updates/${encodeURIComponent(item.id || '')}`);
        const attachments = item.attachments?.length ? `<span class="attachment-count">${item.attachments.length} attachment${item.attachments.length === 1 ? '' : 's'}</span>` : '';
        return `<article class="update-card" data-feed-id="${escapeHTML(key)}"><div class="card-number" aria-hidden="true">${String(index + 1).padStart(2, '0')}</div><div class="card-body"><div class="card-kicker"><span class="status-dot" aria-hidden="true"></span>${dateMarkup}<span class="kicker-divider" aria-hidden="true"></span><span class="department">${department}</span></div><h3>${title}</h3>${contentMarkup}<div class="card-footer">${attachments}<a class="card-open" href="${escapeHTML(link)}" target="_blank" rel="noopener noreferrer" aria-label="Open official update: ${title}"><span>Open</span>${OPEN_ICON}</a></div></div></article>`;
      }

function renderCards(items: FeedItem[], filter: string, theme: string): void {
        const palette = theme === 'dark'
          ? { bg: '#140e0d', surface: '#1d1413', ink: '#f7ece9', muted: '#b8a09c', border: '#382625', accent: '#ff8a80', chip: '#261a18', accentInk: '#1a0c0b' }
          : { bg: '#fdf7f6', surface: '#fff', ink: '#211413', muted: '#7c625f', border: '#f1dfdc', accent: '#c0322b', chip: '#fbeeec', accentInk: '#ffffff' };
        document.documentElement.dataset.theme = theme;
        document.documentElement.style.colorScheme = theme;
        for (const [key, value] of Object.entries(palette)) {
          const property = key === 'bg' ? '--page-bg' : key === 'accentInk' ? '--on-accent' : `--${key}`;
          document.documentElement.style.setProperty(property, value);
        }
        const existing = new Map(Array.from(feed.children, (card) => [
          (card as HTMLElement).dataset.feedId ?? '', card as HTMLElement,
        ]));
        items.forEach((item, index) => {
          const key = String(item.id || item.uuid || `${item.title || item.titleEn || 'update'}-${index}`);
          let card = existing.get(key);
          if (card) {
            existing.delete(key);
          } else {
            const template = document.createElement('template');
            template.innerHTML = cardMarkup(item, index, filter, key);
            const newCard = template.content.firstElementChild;
            if (!(newCard instanceof HTMLElement)) return;
            card = newCard;
          }
          const number = card.querySelector<HTMLElement>('.card-number');
          if (number) number.textContent = String(index + 1).padStart(2, '0');
          const currentAtIndex = feed.children[index];
          if (currentAtIndex !== card) feed.insertBefore(card, currentAtIndex || null);
        });
        existing.forEach((card) => card.remove());
        resizeObserver.observe(document.body);
        reportHeight();
      }

document.addEventListener('click', (event: MouseEvent) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        const button = target.closest<HTMLButtonElement>('.read-more');
        if (!button) return;
        const content = button.previousElementSibling;
        if (!content) return;
        const expanded = content.classList.toggle('expanded');
        button.setAttribute('aria-expanded', String(expanded));
        button.textContent = expanded ? 'Show less' : 'Read more';
        reportHeight();
      });

window.addEventListener('message', (event: MessageEvent<FeedMessage>) => {
        if (event.source !== parent || event.origin !== location.origin || event.data?.source !== 'nepal-feed-parent') return;
        renderCards(Array.isArray(event.data.items) ? event.data.items : [], event.data.filter || 'latest', event.data.theme || 'light');
      });
const resizeObserver = new ResizeObserver(reportHeight);
resizeObserver.observe(document.body);
