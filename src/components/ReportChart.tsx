import { useEffect, useLayoutEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  arcSlicePath,
  clamp,
  formatChartValue,
  isArcChart,
  normalizeChartData,
  polarPoint,
  resolveValues,
  smoothLinePath,
  type ChartValue,
  type Point2D,
  type ReportChartConfig,
  type ReportStat,
} from '../charts';

const { max, min, abs, floor, PI } = Math;
const TAU = PI * 2;
interface Tip {
  i: number;
  t?: string;
  items?: [string, string, string][];
  x?: number;
  y?: number;
}

const useMeasure = typeof window === 'undefined' ? useEffect : useLayoutEffect;

// Keep each line and its area fill within a contiguous run of observations.
function segments(values: ChartValue[], point: (value: number, i: number) => Point2D) {
  const runs: (Point2D & { index: number })[][] = [];
  values.forEach((v, i) => {
    if (v === null) return;
    if (i === 0 || values[i - 1] === null) runs.push([]);
    runs[runs.length - 1].push({ ...point(v, i), index: i });
  });
  return runs;
}

export function ReportChart({ config }: { config: ReportChartConfig }) {
  const ref = useRef<HTMLElement>(null);
  const uid = useId().replace(/:/g, '');
  const d = {
    sparkline: false,
    showLegend: true,
    legendPosition: 'top',
    showTooltips: true,
    showGrid: true,
    showAxes: true,
    showValuesList: true,
    stackBreakpoint: 520,
    ...config.display,
  };
  const s = {
    padding: 20,
    shadow: 'soft',
    hoverLift: false,
    barRadius: 6,
    lineTension: 0.35,
    areaFill: true,
    fillOpacity: 0.14,
    cutout: 0.72,
    ...config.style,
  };
  const [hidden, setHidden] = useState<Set<number>>(() => new Set());
  const [tip, setTip] = useState<Tip | null>(null);
  const [cardW, setCardW] = useState(d.sparkline ? 84 : 520);

  useMeasure(() => {
    if (d.sparkline) return;
    const el = ref.current;
    if (!el) return;
    const set = (w: number) => w > 0 && setCardW((p) => (abs(p - w) < 2 ? p : Math.round(w)));
    set(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => set(e.borderBoxSize?.[0]?.inlineSize ?? el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [d.sparkline]);

  const data = useMemo(() => normalizeChartData(config, hidden), [config, hidden]);
  const { type, labels, datasets, segmentColors, arcValues, arcTotal, scale } = data;
  const arc = isArcChart(type),
    isBar = type === 'bar',
    isPol = type === 'polarArea',
    spark = d.sparkline;
  const showTips = !spark && d.showTooltips,
    showGrid = !spark && d.showGrid,
    showAxes = !spark && d.showAxes;
  const fmt = (v: ChartValue) => formatChartValue(v, config.format);
  const vis = datasets.map((ds, i) => ({ ds, i })).filter(({ i }) => !hidden.has(i));
  // An incomplete composition would give every remaining slice a false share.
  const incomplete = arc && datasets[0]?.values.includes(null);
  const ok = arc ? !incomplete && arcTotal > 0 : vis.some(({ ds }) => ds.values.some((v) => v !== null));
  const aria = config.title || `${type} chart`,
    sideL = d.legendPosition === 'left' || d.legendPosition === 'right';
  const plotW = spark ? 84 : max(120, cardW - s.padding * 2 - (sideL && cardW > d.stackBreakpoint ? 100 : 0)),
    n = labels.length;
  const active = tip?.i ?? null,
    clear = () => setTip(null);
  const catItems = (i: number): [string, string, string][] =>
    vis.map(({ ds }) => [ds.label, fmt(ds.values[i]), ds.color]);
  const hit = (label: string, show: () => void) =>
    showTips
      ? {
          tabIndex: 0,
          role: 'graphics-symbol',
          className: 'rc-h',
          'aria-label': label,
          onMouseEnter: show,
          onFocus: show,
          onBlur: clear,
          onKeyDown: (e: React.KeyboardEvent) => {
            if (e.key === 'Escape') clear();
          },
        }
      : {};
  const catLabel = (i: number) =>
    `${labels[i]}: ${catItems(i)
      .map(([l, v]) => `${l} ${v === '—' ? 'unavailable' : v}`)
      .join(', ')}`;
  const svg = (cls: string, sz: string, body: React.ReactNode) => (
    <svg
      className={cls}
      viewBox={`0 0 ${sz}`}
      role={showTips ? 'group' : 'img'}
      aria-label={aria}
      onMouseLeave={clear}
    >
      <title>{aria}</title>
      {body}
    </svg>
  );

  const renderChart = () => {
    if (arc) {
      const C = 110,
        R = 94,
        iR = type === 'doughnut' ? R * clamp(s.cutout, 0.2, 0.88) : 0,
        gap = n > 1 ? 0.035 : 0;
      const maxV = max(...arcValues);
      const centerLabel = active === null ? 'Total' : labels[active];
      let cur = 0;
      return svg(
        'rc-svg rc-sq',
        '220 220',
        <>
          {isPol &&
            showGrid &&
            [0.25, 0.5, 0.75, 1].map((f) => (
              <circle key={f} className="rc-g" cx={C} cy={C} r={R * f} fill="none" />
            ))}
          {labels.map((lbl, i) => {
            const val = arcValues[i] ?? 0,
              pct = `${((val / (arcTotal || 1)) * 100).toFixed(1)}%`;
            const step = isPol ? TAU / n : (val / (arcTotal || 1)) * TAU;
            const inset = min(gap, step * 0.12) / 2;
            const start = (isPol ? (i / n) * TAU : cur) + inset,
              end = start + step - 2 * inset;
            cur += step;
            const oR = isPol ? (val / maxV) * R : R,
              on = active === i,
              p = arcSlicePath(C, C, on ? oR + 4 : oR, iR, start, end);
            if (!p) return null;
            const pt = polarPoint(C, C, max(oR * 0.72, 24), (start + end) / 2),
              c = segmentColors[i];
            return (
              <path
                key={i}
                d={p}
                fill={c}
                fillOpacity={active !== null && !on ? 0.38 : isPol ? 0.86 : 1}
                {...hit(`${lbl}: ${fmt(val)} (${pct})`, () =>
                  setTip({ i, t: lbl, items: [[pct, fmt(val), c]], x: pt.x / 220, y: pt.y / 220 }),
                )}
              />
            );
          })}
          {type === 'doughnut' && (
            <foreignObject
              aria-hidden="true"
              x={C - iR * 0.8}
              y={C - min(iR * 0.55, 20)}
              width={iR * 1.6}
              height={min(iR * 1.1, 40)}
            >
              <div style={{ textAlign: 'center', lineHeight: `${min(iR * 0.55, 20)}px` }}>
                <div className="rc-fit" style={{ fontSize: min(20, iR * 0.45), fontWeight: 700 }}>
                  {fmt(active === null ? arcTotal : arcValues[active])}
                </div>
                <div className="rc-fit rc-cl" title={centerLabel}>
                  {centerLabel}
                </div>
              </div>
            </foreignObject>
          )}
        </>,
      );
    }

    if (type === 'radar') {
      const C = 140,
        R = 92,
        pt = (i: number, r: number) => polarPoint(C, C, r, (i / n) * TAU);
      const poly = (pts: { x: number; y: number }[]) =>
        pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
      return svg(
        'rc-svg',
        '340 280',
        <g transform="translate(30 0)">
          {showGrid &&
            scale.ticks
              .filter((t) => t > 0)
              .map((t) => (
                <polygon
                  key={t}
                  points={poly(labels.map((_, i) => pt(i, (t / (scale.max || 1)) * R)))}
                  className="rc-g"
                  fill="currentColor"
                  fillOpacity=".018"
                />
              ))}
          {showGrid &&
            labels.map((_, i) => {
              const p = pt(i, R);
              return <line key={i} x1={C} y1={C} x2={p.x} y2={p.y} className="rc-g" />;
            })}
          {showAxes &&
            labels.map((lbl, i) => {
              const p = pt(i, R + 18);
              return (
                <text key={i} x={p.x} y={p.y} textAnchor="middle" dominantBaseline="middle" className="rc-t">
                  {lbl}
                </text>
              );
            })}
          {vis.map(({ ds, i }) => {
            const runs = segments(ds.values, (v, k) => pt(k, (max(0, v) / scale.max) * R));
            const complete = !ds.values.includes(null);
            return runs.map((pts) => (
              <g key={`${i}-${pts[0].index}`}>
                {complete ? (
                  <polygon
                    points={poly(pts)}
                    fill={ds.color}
                    fillOpacity={clamp(s.fillOpacity, 0, 1)}
                    stroke={ds.color}
                    strokeWidth={2}
                  />
                ) : (
                  <polyline points={poly(pts)} fill="none" stroke={ds.color} strokeWidth={2} />
                )}
                {pts.map((p) => (
                  <circle
                    key={p.index}
                    cx={p.x}
                    cy={p.y}
                    r={active === p.index ? 5 : (s.pointRadius ?? 3)}
                    fill={ds.color}
                    stroke="var(--story-card-bg)"
                    strokeWidth={1.6}
                  />
                ))}
              </g>
            ));
          })}
          {showTips &&
            labels.map((_, i) => {
              const p = pt(i, R * 0.72);
              return (
                <circle
                  key={`h${i}`}
                  cx={p.x}
                  cy={p.y}
                  r={18}
                  fill="transparent"
                  {...hit(catLabel(i), () =>
                    setTip({ i, t: labels[i], items: catItems(i), x: (p.x + 30) / 340, y: p.y / 280 }),
                  )}
                />
              );
            })}
        </g>,
      );
    }

    const h = s.height ?? (spark ? 42 : 240),
      pL = showAxes ? 52 : spark ? 2 : 10,
      pR = spark ? 2 : isBar ? 10 : 24;
    const slotW = max(1, (plotW - pL - pR) / n),
      sc = max(1, vis.length),
      gw = slotW * 0.66,
      gap = sc > 1 ? 4 : 0;
    const bw = clamp((gw - gap * (sc - 1)) / sc, 4, 42),
      groupSpan = bw * sc + gap * (sc - 1);
    const barLabels = isBar && !spark && (d.showValues ?? (bw >= 30 && n <= 8 && sc <= 2));
    const pT = spark ? 4 : barLabels ? 24 : 14,
      pB = showAxes ? (barLabels && scale.min < 0 ? 38 : 28) : spark ? 4 : barLabels ? 20 : 10;
    const iW = max(10, plotW - pL - pR),
      iH = max(10, h - pT - pB),
      yAt = (v: number) => pT + iH - ((v - scale.min) / (scale.max - scale.min || 1)) * iH;
    const y0 = yAt(clamp(0, scale.min, scale.max)),
      xAt = (i: number) =>
        isBar ? pL + ((i + 0.5) / n) * iW : n < 2 ? pL + iW / 2 : pL + (i / (n - 1)) * iW;
    const tickDecimals = max(config.format?.decimals ?? 0, -floor(Math.log10(scale.step)));
    const tickCount = min(n, max(2, floor(iW / 54)));
    const xTicks = Array.from({ length: tickCount }, (_, i) =>
      Math.round((i * (n - 1)) / max(1, tickCount - 1)),
    );
    const ptR = s.pointRadius ?? (spark ? 0 : 3.5),
      goal = config.goalLine;
    const barD = (x: number, y: number, w: number, bh: number, neg: boolean) => {
      const r = clamp(s.barRadius, 0, min(w / 2, bh));
      if (r <= 0.1) return `M${x} ${y}h${w}v${bh}h${-w}Z`;
      return neg
        ? `M${x} ${y}H${x + w}V${y + bh - r}Q${x + w} ${y + bh} ${x + w - r} ${y + bh}H${x + r}Q${x} ${y + bh} ${x} ${y + bh - r}Z`
        : `M${x} ${y + bh}V${y + r}Q${x} ${y} ${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${y + bh}Z`;
    };

    return svg(
      'rc-svg',
      `${plotW} ${h}`,
      <>
        <defs>
          <clipPath id={`c${uid}`}>
            <rect
              x={isBar ? pL : pL - 6}
              y={pT - (barLabels ? 24 : 6)}
              width={isBar ? iW : iW + 12}
              height={iH + (barLabels ? 42 : 10)}
            />
          </clipPath>
          {vis.map(({ ds, i }) => (
            <linearGradient key={i} id={`g${uid}-${i}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={ds.color} />
              <stop offset="100%" stopColor={ds.color} stopOpacity={isBar ? 0.78 : 0} />
            </linearGradient>
          ))}
          {isBar &&
            vis.map(({ ds, i }) => (
              <linearGradient key={`n${i}`} id={`gn${uid}-${i}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={ds.color} stopOpacity={isBar ? 0.78 : 0} />
                <stop offset="100%" stopColor={ds.color} />
              </linearGradient>
            ))}
        </defs>
        {showGrid &&
          scale.ticks.map((t) => (
            <line
              key={t}
              className={t ? 'rc-g rc-gd' : 'rc-z'}
              x1={pL}
              x2={pL + iW}
              y1={yAt(t)}
              y2={yAt(t)}
            />
          ))}
        {showAxes &&
          scale.ticks.map((t) => (
            <text
              key={`y${t}`}
              className="rc-t"
              x={pL - 8}
              y={yAt(t)}
              dominantBaseline="middle"
              textAnchor="end"
            >
              {formatChartValue(t, { ...config.format, decimals: tickDecimals })}
            </text>
          ))}
        {showAxes &&
          xTicks.map((i) => (
            <text key={`x${i}`} className="rc-t" x={xAt(i)} y={h - 8} textAnchor="middle">
              {labels[i]}
            </text>
          ))}
        <g clipPath={`url(#c${uid})`}>
          {!isBar && active !== null && (
            <line
              className="rc-g"
              x1={xAt(active)}
              x2={xAt(active)}
              y1={pT}
              y2={pT + iH}
              strokeDasharray="3 3"
            />
          )}
          {isBar
            ? labels.map((_, ci) => {
                const dim = active !== null && active !== ci;
                return (
                  <g key={ci} className={dim ? 'rc-dim' : undefined}>
                    {active === ci && (
                      <rect
                        fill="currentColor"
                        fillOpacity=".045"
                        x={pL + ci * slotW + 3}
                        y={pT - 2}
                        width={max(0, slotW - 6)}
                        height={iH + 4}
                        rx={8}
                      />
                    )}
                    {vis.map(({ ds, i }, si) => {
                      const v = ds.values[ci];
                      if (v === null) return null;
                      const neg = v < 0,
                        yV = yAt(v),
                        bh = max(0, abs(y0 - yV)),
                        y = min(yV, y0);
                      const x = xAt(ci) - groupSpan / 2 + si * (bw + gap);
                      return (
                        <g key={i}>
                          <path
                            d={barD(x, y, bw, bh, neg)}
                            fill={`url(#${neg ? 'gn' : 'g'}${uid}-${i})`}
                            className="rc-bar"
                            style={{
                              transformOrigin: `${x + bw / 2}px ${y0}px`,
                              animationDelay: `${ci * 35}ms`,
                            }}
                          />
                          {barLabels && (
                            <text
                              className="rc-bv"
                              x={x + bw / 2}
                              y={
                                neg ? y + bh + 12 : y - (goal && abs(yAt(goal.value) - (y - 6)) < 6 ? 16 : 6)
                              }
                              textAnchor="middle"
                            >
                              {fmt(v)}
                            </text>
                          )}
                        </g>
                      );
                    })}
                  </g>
                );
              })
            : vis.map(({ ds, i }) =>
                segments(ds.values, (v, k) => ({ x: xAt(k), y: yAt(v) })).map((pts) => {
                  const ln = smoothLinePath(pts, s.lineTension);
                  return (
                    <g key={`${i}-${pts[0].index}`}>
                      {s.areaFill && pts.length > 1 && (
                        <path
                          d={`${ln} L${pts[pts.length - 1].x} ${y0} L${pts[0].x} ${y0} Z`}
                          fill={`url(#g${uid}-${i})`}
                          fillOpacity={clamp(s.fillOpacity, 0, 1)}
                        />
                      )}
                      {pts.length > 1 && (
                        <path
                          d={ln}
                          fill="none"
                          stroke={ds.color}
                          strokeWidth={spark ? 2 : 2.8}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          pathLength={1}
                          className="rc-line"
                        />
                      )}
                      {(pts.length === 1 || (!spark && (ptR > 0 || active !== null))) &&
                        pts.map((p) => (
                          <circle
                            key={p.index}
                            cx={p.x}
                            cy={p.y}
                            r={
                              active === p.index ? max(4.5, ptR + 1.5) : pts.length === 1 ? max(ptR, 2) : ptR
                            }
                            fill={ds.color}
                            stroke="var(--story-card-bg)"
                            strokeWidth={1.6}
                          />
                        ))}
                    </g>
                  );
                }),
              )}
          {isBar && showGrid && scale.min <= 0 && scale.max >= 0 && (
            <line className="rc-z" x1={pL} x2={pL + iW} y1={y0} y2={y0} />
          )}
          {showTips &&
            labels.map((_, i) => {
              const half = (isBar ? slotW : iW / max(1, n - 1)) / 2;
              const x = max(pL, xAt(i) - half),
                right = min(pL + iW, xAt(i) + half);
              const y = min(
                pT + iH,
                ...vis.map(({ ds }) => (ds.values[i] === null ? Infinity : yAt(ds.values[i]))),
              );
              return (
                <rect
                  key={`h${i}`}
                  x={x}
                  y={pT}
                  width={right - x}
                  height={iH}
                  fill="transparent"
                  {...hit(catLabel(i), () =>
                    setTip({ i, t: labels[i], items: catItems(i), x: xAt(i) / plotW, y: y / h }),
                  )}
                />
              );
            })}
        </g>
        {goal &&
          !spark &&
          goal.value >= scale.min &&
          goal.value <= scale.max &&
          (() => {
            const gy = yAt(goal.value),
              col = goal.color || 'var(--primary)',
              gt = goal.label ? `${goal.label} (${fmt(goal.value)})` : '';
            return (
              <g pointerEvents="none">
                <line
                  x1={pL}
                  x2={pL + iW}
                  y1={gy}
                  y2={gy}
                  stroke={col}
                  strokeWidth={goal.lineWidth ?? 1.5}
                  strokeDasharray={goal.dash || '5 4'}
                  strokeOpacity={0.85}
                />
                {(goal.showLabel ?? true) && gt && (
                  <foreignObject x={pL} y={gy < 21 ? gy + 2 : gy - 21} width={iW} height={20}>
                    <div
                      className="rc-fit"
                      title={gt}
                      style={{
                        color: col,
                        background: 'var(--story-card-bg)',
                        marginLeft: 'auto',
                        width: 'fit-content',
                        maxWidth: '100%',
                        fontSize: 11,
                        lineHeight: '17px',
                        fontWeight: 600,
                        padding: '0 6px',
                        borderRadius: 10,
                        border: '1px solid',
                      }}
                    >
                      {gt}
                    </div>
                  </foreignObject>
                )}
              </g>
            );
          })()}
      </>,
    );
  };

  if (spark)
    return (
      <div className="rc-sparkline" style={{ width: 84, flexShrink: 0 }}>
        {ok && renderChart()}
      </div>
    );

  const legend = d.showLegend && !arc && datasets.length > 1 && (
    <div className={`rc-legend${sideL ? ' is-v' : ''}`} role="group" aria-label="Chart series">
      {datasets.map((ds, i) => (
        <button
          key={i}
          type="button"
          className={hidden.has(i) ? 'is-off' : undefined}
          aria-pressed={!hidden.has(i)}
          onClick={() =>
            setHidden((p) => {
              const nx = new Set(p);
              nx.has(i) ? nx.delete(i) : nx.size < datasets.length - 1 && nx.add(i);
              return nx;
            })
          }
        >
          <i style={{ backgroundColor: ds.color }} aria-hidden="true" />
          {ds.label}
        </button>
      ))}
    </div>
  );
  const listNode = arc && d.showValuesList && ok && (
    <ul className="rc-values-list" aria-label="Segment values">
      {labels.map((lbl, i) => (
        <li
          key={i}
          style={{
            backgroundImage: `linear-gradient(${segmentColors[i]},${segmentColors[i]})`,
            backgroundRepeat: 'no-repeat',
            backgroundPosition: 'left bottom',
            backgroundSize: `${(arcValues[i] / arcTotal) * 100}% 2px`,
          }}
          className={active === i ? 'is-on' : undefined}
          onMouseEnter={() => setTip({ i })}
          onMouseLeave={clear}
        >
          <span>
            <i style={{ backgroundColor: segmentColors[i] }} aria-hidden="true" />
            <span>{lbl}</span>
          </span>
          <span>
            <strong>{fmt(arcValues[i] ?? 0)}</strong>
            {!(config.format?.suffix === '%' && abs(arcTotal - 100) < 1) && (
              <small>{(((arcValues[i] ?? 0) / arcTotal) * 100).toFixed(1)}%</small>
            )}
          </span>
        </li>
      ))}
    </ul>
  );

  return (
    <figure
      ref={ref}
      className={`rc-card rc-sh-${s.shadow}${s.hoverLift ? ' is-lift' : ''}${config.animate === false ? '' : ' is-anim'}`}
      style={
        {
          '--rc-p': `${s.padding}px`,
          '--rc-r': s.radius && `${s.radius}px`,
          '--rc-bw': s.borderWidth !== undefined ? `${s.borderWidth}px` : undefined,
          '--rc-ms':
            config.animationDuration !== undefined
              ? `${clamp(config.animationDuration, 0, 4000)}ms`
              : undefined,
        } as CSSProperties
      }
    >
      {(config.title || config.description) && (
        <figcaption className="rc-hd" style={{ gap: 4 }}>
          {config.title && <h3>{config.title}</h3>}
          {config.description && <p>{config.description}</p>}
        </figcaption>
      )}
      {d.legendPosition === 'top' && legend}
      <div
        className={`rc-body${listNode || (legend && sideL) ? ' is-split' : ''}${cardW <= d.stackBreakpoint ? ' is-n' : ''}`}
      >
        {d.legendPosition === 'left' && legend}
        <div className="rc-plot" style={type === 'radar' ? { maxWidth: 420 } : undefined}>
          {ok ? (
            renderChart()
          ) : (
            <p style={{ padding: 36, textAlign: 'center' }}>
              {incomplete ? 'Incomplete data. Shares cannot be calculated.' : 'No data to display.'}
            </p>
          )}
          {showTips && tip?.items && (
            <div
              className="rc-tip"
              aria-hidden="true"
              style={{
                left: `${clamp((tip.x ?? 0) * 100, 4, 96)}%`,
                top: `${clamp((tip.y ?? 0) * 100, 4, 96)}%`,
                transform: `translate(-${clamp((tip.x ?? 0) * 100, 4, 96)}%,${(tip.y ?? 0) < 0.25 ? '12px' : 'calc(-100% - 10px)'})`,
              }}
            >
              {tip.t && <b>{tip.t}</b>}
              {tip.items.map(([l, v, c], i) => (
                <div key={i}>
                  <i style={{ backgroundColor: c }} aria-hidden="true" />
                  <span>{l}</span>
                  <strong>{v}</strong>
                </div>
              ))}
            </div>
          )}
        </div>
        {listNode}
        {d.legendPosition === 'right' && legend}
      </div>
      {d.legendPosition === 'bottom' && legend}
      {config.source && <p className="rc-src">Source: {config.source}</p>}
    </figure>
  );
}

export const ReportStats = ({ stats }: { stats: readonly ReportStat[] }) => (
  <div className="rc-stats">
    {stats.map((s, i) => {
      const sp = s.sparkline ? resolveValues(s.sparkline) : [];
      return (
        <div className="rc-stat" key={i}>
          <div>
            <span>{s.label}</span>
            <strong>{s.value}</strong>
            {s.delta && (
              <em
                style={{
                  background: 'color-mix(in srgb,currentColor 9%,transparent)',
                  borderRadius: 8,
                  padding: '2px 6px',
                  alignSelf: 'start',
                }}
                className={`rc-stat-delta--${s.trend ?? 'neutral'}`}
              >
                {s.delta}
              </em>
            )}
          </div>
          {sp.length > 1 && (
            <ReportChart
              config={{
                type: 'line',
                labels: sp.map(String),
                datasets: [{ label: s.label, values: sp, color: s.color }],
                display: { sparkline: true },
                style: { height: 42 },
              }}
            />
          )}
        </div>
      );
    })}
  </div>
);

export const ReportChartGrid = ({ charts }: { charts: readonly ReportChartConfig[] }) => (
  <div className="rc-grid">
    {charts.map((c, i) => (
      <div key={c.id ?? i} className={c.span === 2 ? 'is-span-2' : undefined}>
        <ReportChart config={c} />
      </div>
    ))}
  </div>
);

export default ({
  stats,
  charts,
}: {
  stats?: readonly ReportStat[];
  charts?: readonly ReportChartConfig[];
}) => (
  <div className="rc-wrap">
    {stats?.length ? <ReportStats stats={stats} /> : null}
    {charts?.length ? <ReportChartGrid charts={charts} /> : null}
  </div>
);
