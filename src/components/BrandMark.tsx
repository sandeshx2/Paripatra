export function BrandMark() {
  return (
    <svg
      className="folio-brand-mark"
      viewBox="0 0 100 100"
      fill="none"
      aria-hidden="true"
    >
      <path
        className="folio-brand-stroke folio-brand-stroke--1"
        pathLength={1}
        d="M28 18H69L83 41 69 64H46L34 85"
      />
      <path
        className="folio-brand-stroke folio-brand-stroke--2"
        pathLength={1}
        d="M21 31H62L68 41 62 51H38L19 84"
      />
    </svg>
  );
}

export function ReportsLoader({ section = 'reports' }: { section?: string }) {
  return (
    <div className="reports-loader" role="status" aria-label={'Loading ' + section}>
      <BrandMark />
    </div>
  );
}
