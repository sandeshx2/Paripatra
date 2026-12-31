import { renderToStaticMarkup } from 'react-dom/server';
import { SUBJECT_VIEWS, type ReaderKey, type ReaderPage } from '../scripts/seo-pages.mjs';
import { isNewsSubject } from '../src/news-topics';
import { BrandMark } from '../src/components/BrandMark';
import { Population } from '../src/components/Population';
import { SectionNav } from '../src/components/SectionNav';
import { statisticsPage } from './statistics';
import { SiteFooter } from '../src/components/SiteFooter';
import { latestHeadlines, type Headline } from './news-preview';

const headings = {
  home: 'Nepal government notices and news',
  ipo: 'Nepal IPO and FPO news',
  tender: 'Nepal government tenders',
  loksewa: 'Loksewa Aayog notices and vacancies',
  reports: 'Nepal government reports',
  statistics: 'Nepal statistics',
  calendar: 'Nepali calendar and BS / AD date converter',
};

// Mark up the visible list directly so its structured data cannot outlive it
// when the live reader replaces the snapshot.
function Publications({ entries, page }: { entries: Headline[]; page: ReaderKey }) {
  return (
    <section id={page === 'reports' ? 'latest-reports' : 'latest-notices'} data-feed={page} className="feed-stage"
      itemScope itemType="https://schema.org/ItemList">
      <h2 className="story-headline" itemProp="name">
        {page === 'reports' ? 'Recent publications' : 'Latest notices'}
      </h2>
      <ol className="feed-stage">
        {entries.map(({ title, publisher, date, url }, index) => (
          <li key={url} itemProp="itemListElement" itemScope itemType="https://schema.org/ListItem">
            <meta itemProp="position" content={String(index + 1)} />
            <article className="story-item" itemProp="item" itemScope itemType="https://schema.org/CreativeWork">
              <a className="story-summary" href={url} itemProp="url">
                <div className="story-summary-main">
                  <div className="story-meta">
                    <span className="story-source" itemProp="publisher" itemScope itemType="https://schema.org/Organization">
                      <span itemProp="name">{publisher}</span>
                    </span>
                    <time itemProp="datePublished" dateTime={date}>{date}</time>
                  </div>
                  <h3 className="story-headline" lang={/[\u0900-\u097f]/.test(title) ? 'ne' : 'en'} itemProp="name">{title}</h3>
                </div>
              </a>
            </article>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function renderSectionNav(current: 'map' | 'tools' | 'faq') {
  return renderToStaticMarkup(<SectionNav current={current} />);
}

export function renderReader(page: ReaderPage, rows: Headline[]) {
  const entries = latestHeadlines(rows);
  const heading = isNewsSubject(page.key) ? SUBJECT_VIEWS[page.key].heading : headings[page.key];
  const section = page.key === 'reports' || page.key === 'statistics' || page.key === 'calendar' ? page.key : 'news';
  return renderToStaticMarkup(
    <div className="folio-main" lang="en">
      <div className="folio-canvas">
        <header className="folio-topbar">
          <a className="folio-brand" href="/news">
            <BrandMark />
            <span className="folio-brand-title">Paripatra</span>
          </a>
          <SectionNav current={section} />
        </header>
        <main className="section-view">
          <header className="folio-header">
            <h1 className="folio-heading">{heading}</h1>
            <p className="folio-subheading">{page.description}</p>
          </header>
          {section === 'statistics' ? (
            <div id="statistics-preview">
              <Population provinces={statisticsPage([], []).provinces} />
            </div>
          ) :
            entries.length ? <Publications entries={entries} page={page.key} /> : (
            <p className="folio-subheading">
              {page.key === 'ipo' ? (
                <>Read the latest <a className="story-action-link" href="https://www.sharesansar.com/category/ipo-fpo-news">IPO and FPO headlines on Sharesansar</a> or enable JavaScript to browse them here.</>
              ) : (
                <>Enable JavaScript to use the {page.key === 'calendar' ? 'calendar' : 'live feed'}.{' '}
                  <a className="story-action-link" href="/faq">How to use Paripatra</a></>
              )}
            </p>
          )}
        </main>
        <SiteFooter section={section} />
      </div>
    </div>,
  );
}
