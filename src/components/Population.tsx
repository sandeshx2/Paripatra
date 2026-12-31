import type { StatisticsPage } from '../reports';

const number = new Intl.NumberFormat('en-US');

export function Population({ provinces }: Pick<StatisticsPage, 'provinces'>) {
  const total = provinces.reduce((sum, [, value]) => sum + value, 0);
  return (
    <figure className="rc-card census">
      <figcaption className="rc-hd">
        <h2 className="story-headline">Population by province</h2>
        <p>{number.format(total)} people · 2021 census</p>
      </figcaption>
      {provinces.map(([name, count]) => (
        <div key={name}>
          <span>{name}</span>
          <i aria-hidden="true" style={{ width: count / provinces[0][1] * 100 + '%' }} />
          <strong>{number.format(count)}</strong>
        </div>
      ))}
      <div className="story-brief-footer">
        <a className="story-action-link" href="https://censusresults.nsonepal.gov.np/">National Statistics Office</a>
        <a className="story-action-link" href="/map">Explore district map</a>
      </div>
    </figure>
  );
}
