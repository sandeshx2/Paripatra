import type { AppSection } from '../types';

export function SiteFooter({ section }: { section: AppSection }) {
  const publications = section === 'reports' || section === 'statistics';
  return (
    <footer className="folio-footer" lang="en">
      <nav aria-label="News feeds">
        <strong>News</strong>
        <a href="/news">Government notices</a>
        <a href="/news?feed=loksewa">Loksewa notices</a>
        <a href="/news?department=Tender">Public tenders</a>
        <a href="/news?feed=ipo">IPO and FPO news</a>
        <a href="/news?topic=banking">Banking news</a>
        <a href="/news?topic=health">Health notices</a>
        <a href="/news?topic=safety">Safety alerts</a>
      </nav>
      <nav aria-label="Reports and tools">
        <strong>Resources</strong>
        <a href="/reports">Government reports</a>
        <a href="/statistics">Statistics</a>
        <a href="/calander">Nepali calendar</a>
        <a href="/map">Nepal district map</a>
        <a href="/tools">Number and land converters</a>
      </nav>
      <nav aria-label="Original publishers" key={section}>
        <strong>{publications ? 'Report publishers' : 'News sources'}</strong>
        {publications ? (
          <>
            <a href="https://www.nrb.org.np/">Nepal Rastra Bank</a>
            <a href="https://mof.gov.np/">Ministry of Finance</a>
            <a href="https://nsonepal.gov.np/">National Statistics Office</a>
          </>
        ) : (
          <>
            <a href="https://nepal.gov.np/updates">Government of Nepal</a>
            <a href="https://psc.gov.np/">Public Service Commission</a>
            <a href="https://www.bolpatra.gov.np/">e-GP procurement</a>
            <a href="https://www.sharesansar.com/category/ipo-fpo-news">Sharesansar IPO/FPO</a>
          </>
        )}
      </nav>
      <nav aria-label="About Paripatra">
        <strong>Paripatra</strong>
        <a href="/faq">FAQ</a>
        <a href="/llms.txt">AI guide</a>
        <a href="/openapi.json">OpenAPI specification</a>
        <a href="https://github.com/sandeshx2/paripatra">GitHub</a>
      </nav>
    </footer>
  );
}
