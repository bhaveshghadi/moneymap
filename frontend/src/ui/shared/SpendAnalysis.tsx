'use client';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { qs } from '../lib/api';
import { useApi } from '../contexts/ShellCtx';
import { useMask } from '../contexts/MaskCtx';
import type { Analysis, AnalysisCategory, AnalysisPoint } from '../lib/types';
import { fmtDate, rs } from '../lib/format';
import { Money } from '../primitives/Money';
import { Icon } from '../primitives/Icon';
import { CategoryGlyph } from '../primitives/CategoryGlyph';
import { TxnRow } from './TxnRow';
import { useTxn } from '../contexts/TxnCtx';

const TOP = 5; // categories shown before "+N categories"; the donut keeps these and folds the rest into "Other"

type FilterPatch = Partial<Record<'type' | 'category' | 'uncategorised' | 'essential' | 'invested' | 'q' | 'from' | 'to', string>>;

const short = (iso: string) => new Date(iso + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
const range = (a: string, b: string) => (a === b ? short(a) : `${short(a)} – ${short(b)}`);

/** "▲ 18%" against the period before; null when there's nothing to compare with. */
function change(now: number, before: number): { up: boolean; pct: number } | null {
  if (!before) return null;
  const pct = Math.round(((now - before) * 100) / Math.abs(before));
  return { up: pct >= 0, pct: Math.abs(pct) };
}

/** The Analysis tab of the Transactions page: follows the page's account and date filters. */
export function SpendAnalysis({
  accountId,
  from,
  to,
  onFilter,
}: {
  accountId: string; // '' = all accounts
  from: string;
  to: string;
  onFilter: (patch: FilterPatch) => void;
}) {
  const { data: a, error } = useApi<Analysis>(`/transactions/analysis${qs({ account_id: accountId, date_from: from, date_to: to })}`);
  if (error) return <div className="form-error">{error}</div>;
  if (!a) return <div className="muted" style={{ padding: '8px 2px', fontSize: 13 }}>Working it out…</div>;
  return (
    <section className="spend" aria-label="Spend analysis">
      <p className="muted spend-period">
        <Icon name="calendar" size={14} />{' '}
        {a.all_time ? (
          <>
            <b>All time</b> · since {fmtDate(a.date_from)}
          </>
        ) : (
          <>
            <b>{range(a.date_from, a.date_to)}</b> · compared with {range(a.previous_from, a.previous_to)}
          </>
        )}
      </p>
      <Body a={a} onFilter={onFilter} />
    </section>
  );
}

function Body({ a, onFilter }: { a: Analysis; onFilter: (patch: FilterPatch) => void }) {
  const t = a.totals;
  const p = a.previous;
  const series = (k: keyof Omit<AnalysisPoint, 'start'>) => a.trend.map((x) => x[k]);
  const net = a.trend.map((x) => x.inflow - x.outflow);
  return (
    <div className="spend-body">
      <div className="spend-tiles">
        <Tile label="Inflow" icon="arrow-down-to-line" value={t.inflow} before={p.inflow} points={series('inflow')} tone="in"
          hint="Income" onClick={() => onFilter({ type: 'deposit' })} />
        <Tile label="Outflow" icon="arrow-up-from-line" value={t.outflow} before={p.outflow} points={series('outflow')} tone="out"
          hint="Spending, not transfers" onClick={() => onFilter({ type: 'withdrawal' })} />
        <Tile label="Cash flow" icon="scale" value={t.net} before={p.net} points={net} tone="net" signed
          hint="Inflow − outflow" />
        <Tile label="Invested" icon="trending-up" value={t.invested} before={p.invested} points={series('invested')} tone="inv"
          hint="Into investments" onClick={() => onFilter({ type: 'transfer', invested: '1' })} />
      </div>

      <div className="card spend-card spend-main">
        <Categories a={a} onFilter={onFilter} />
        <div className="spend-donut-col">
          <Donut a={a} onFilter={onFilter} />
          <Essential a={a} onFilter={onFilter} />
        </div>
      </div>

      <div className="spend-more">
        <Bars a={a} />
        <Payees a={a} onFilter={onFilter} />
        <Biggest a={a} />
        <Upcoming a={a} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- tiles

function Spark({ points, tone }: { points: number[]; tone: string }) {
  const w = 200;
  const h = 28;
  if (points.length < 2 || points.every((v) => v === 0)) return <svg className="spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden />;
  const min = Math.min(0, ...points);
  const max = Math.max(...points, min + 1);
  const x = (i: number) => (i * (w - 4)) / (points.length - 1) + 2;
  const y = (v: number) => h - 3 - ((v - min) * (h - 6)) / (max - min);
  const d = points.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  return (
    <svg className={`spark spark-${tone}`} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden>
      <path d={d} fill="none" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Tile(props: {
  label: string;
  icon: string;
  value: number;
  before: number;
  points: number[];
  tone: string;
  hint: string;
  signed?: boolean;
  onClick?: () => void;
}) {
  const c = change(props.value, props.before);
  const inner = (
    <>
      <span className="spend-tile-label"><Icon name={props.icon} size={14} /> {props.label}</span>
      <div className="spend-tile-value">
        <Money amount={rs(props.value)} compact sign={props.signed && props.value !== 0} pos={!props.signed || props.value >= 0} interactive={false} />
      </div>
      <Spark points={props.points} tone={props.tone} />
      <div className="muted spend-tile-sub">
        {c ? <>{c.up ? '▲' : '▼'} {c.pct}% vs before</> : props.hint}
      </div>
    </>
  );
  return props.onClick ? (
    <button type="button" className={`spend-tile tone-${props.tone}`} onClick={props.onClick} title={`${props.hint} — show these`}>{inner}</button>
  ) : (
    <div className={`spend-tile tone-${props.tone}`} title={props.hint}>{inner}</div>
  );
}

// ---------------------------------------------------------------- where it went

const pick = (c: AnalysisCategory): FilterPatch =>
  c.id === null ? { type: 'withdrawal', category: '', uncategorised: '1', essential: '' } : { type: 'withdrawal', category: String(c.id), uncategorised: '', essential: '' };

function Categories({ a, onFilter }: { a: Analysis; onFilter: (patch: FilterPatch) => void }) {
  const [all, setAll] = useState(false);
  const cats = a.categories;
  const rest = cats.slice(TOP);
  const shown = all ? cats : cats.slice(0, TOP);
  if (!cats.length) return <div className="muted spend-empty">No spending in this period.</div>;
  return (
    <div className="spend-cats">
      <div className="spend-sub">Top categories</div>
      <div className="spend-cat-grid">
        {shown.map((c, i) => {
          const ch = change(c.amount, c.previous);
          return (
            <button key={c.id ?? 'none'} type="button" className="spend-cat" onClick={() => onFilter(pick(c))} title={`Show ${c.name}`}>
              <span className="spend-dot" style={{ background: i < TOP ? `var(--viz-${i + 1})` : 'var(--viz-other)' }} aria-hidden />
              <CategoryGlyph icon={c.icon} color={c.color} size={30} />
              <span className="spend-cat-name">
                <b>{c.name}</b>
                <span className="muted">{c.pct.toFixed(1)}%{ch ? ` · ${ch.up ? '▲' : '▼'} ${ch.pct}%` : !a.all_time && c.previous === 0 && c.amount ? ' · new' : ''}</span>
              </span>
              <span className="spend-cat-amt"><Money amount={rs(c.amount)} precise interactive={false} /></span>
              <Icon name="chevron-right" size={14} />
            </button>
          );
        })}
        {!all && rest.length > 0 && (
          <button type="button" className="spend-cat spend-cat-more" onClick={() => setAll(true)}>
            <span className="spend-dot" style={{ background: 'var(--viz-other)' }} aria-hidden />
            <span className="spend-cat-name">
              <b>+{rest.length} categor{rest.length === 1 ? 'y' : 'ies'}</b>
              <span className="muted">{rest.reduce((s, c) => s + c.pct, 0).toFixed(1)}% · see all</span>
            </span>
            <span className="spend-cat-amt"><Money amount={rs(rest.reduce((s, c) => s + c.amount, 0))} precise interactive={false} /></span>
            <Icon name="chevron-down" size={14} />
          </button>
        )}
      </div>
    </div>
  );
}

function Donut({ a, onFilter }: { a: Analysis; onFilter: (patch: FilterPatch) => void }) {
  const total = a.totals.outflow;
  const slices = useMemo(() => {
    const top = a.categories.slice(0, TOP).map((c, i) => ({ c, amount: c.amount, color: `var(--viz-${i + 1})` }));
    const other = a.categories.slice(TOP).reduce((s, c) => s + c.amount, 0);
    return other > 0 ? [...top, { c: null, amount: other, color: 'var(--viz-other)' }] : top;
  }, [a.categories]);
  const r = 70;
  const sw = 22;
  const circ = 2 * Math.PI * r;
  let offset = 0;
  return (
    <div className="spend-donut">
      <svg viewBox="0 0 180 180" width="180" height="180" role="img" aria-label={`Spending by category, total ${Math.round(rs(total))} rupees`}>
        <circle cx="90" cy="90" r={r} fill="none" stroke="var(--bg-subtle)" strokeWidth={sw} />
        {total > 0 &&
          slices.map((s, i) => {
            const len = (s.amount / total) * circ;
            const gap = slices.length > 1 ? Math.min(2, len / 2) : 0; // a 2px surface gap between slices
            const el = (
              <circle
                key={i}
                cx="90"
                cy="90"
                r={r}
                fill="none"
                stroke={s.color}
                strokeWidth={sw}
                strokeDasharray={`${Math.max(0, len - gap)} ${circ}`}
                strokeDashoffset={-offset}
                transform="rotate(-90 90 90)"
                className={s.c ? 'spend-slice' : undefined}
                onClick={s.c ? () => onFilter(pick(s.c as AnalysisCategory)) : undefined}
              >
                <title>{`${s.c ? s.c.name : 'Other categories'}: ₹${Math.round(rs(s.amount)).toLocaleString('en-IN')} (${((s.amount * 100) / total).toFixed(1)}%)`}</title>
              </circle>
            );
            offset += len;
            return el;
          })}
      </svg>
      <div className="spend-donut-mid">
        <Money amount={rs(total)} compact interactive={false} />
        <span className="muted">spent</span>
      </div>
    </div>
  );
}

function Essential({ a, onFilter }: { a: Analysis; onFilter: (patch: FilterPatch) => void }) {
  const total = a.essential + a.non_essential;
  if (!total) return null;
  const pct = Math.round((a.essential * 100) / total);
  return (
    <div className="spend-ess">
      <div className="spend-ess-bar" aria-hidden>
        <span style={{ width: `${pct}%` }} />
      </div>
      <div className="spend-ess-legend">
        <button type="button" onClick={() => onFilter({ type: 'withdrawal', category: '', uncategorised: '', essential: '1' })}>
          <i className="sw-ess" /> Needs {pct}%
        </button>
        <button type="button" onClick={() => onFilter({ type: 'withdrawal', category: '', uncategorised: '', essential: '0' })}>
          <i className="sw-non" /> Wants {100 - pct}%
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- more

function Bars({ a }: { a: Analysis }) {
  const { masked } = useMask();
  const pts = a.trend;
  const max = Math.max(1, ...pts.map((p) => p.outflow));
  const w = 560;
  const h = 150;
  const bw = Math.max(2, Math.min(28, (w - 4) / pts.length - 2));
  const step = (w - 4) / pts.length;
  const unit = a.step === 'day' ? 'day' : a.step === 'week' ? 'week' : 'month';
  const label = (p: AnalysisPoint) =>
    a.step === 'month'
      ? new Date(p.start + 'T00:00:00').toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })
      : a.step === 'week'
        ? `Week of ${fmtDate(p.start)}`
        : fmtDate(p.start);
  return (
    <div className="card spend-card">
      <div className="spend-sub">Spending by {unit}</div>
      <svg viewBox={`0 0 ${w} ${h + 2}`} width="100%" height={h + 2} preserveAspectRatio="none" role="img" aria-label={`Spending by ${unit}`}>
        <line x1="0" x2={w} y1={h} y2={h} stroke="var(--border)" strokeWidth="1" />
        {pts.map((p, i) => {
          const bh = p.outflow ? Math.max(3, (p.outflow / max) * (h - 6)) : 0;
          const x = 2 + i * step + (step - bw) / 2;
          return (
            <g key={p.start}>
              <rect x={x - 1} y={0} width={bw + 2} height={h} fill="transparent">
                <title>{`${label(p)}: ${masked ? 'hidden' : '₹' + Math.round(rs(p.outflow)).toLocaleString('en-IN')}`}</title>
              </rect>
              {bh > 0 && <rect x={x} y={h - bh} width={bw} height={bh} rx={Math.min(3, bw / 2)} className="spend-bar" pointerEvents="none" />}
            </g>
          );
        })}
      </svg>
      <div className="muted spend-axis"><span>{a.step === 'day' ? short(a.date_from) : fmtDate(a.date_from)}</span><span>{a.step === 'day' ? short(a.date_to) : fmtDate(a.date_to)}</span></div>
    </div>
  );
}

function Payees({ a, onFilter }: { a: Analysis; onFilter: (patch: FilterPatch) => void }) {
  return (
    <div className="card spend-card">
      <div className="spend-sub">Top payees</div>
      {a.payees.length === 0 ? (
        <div className="muted spend-empty">No named payees yet.</div>
      ) : (
        a.payees.map((p) => (
          <button key={p.account_id} type="button" className="spend-line" onClick={() => onFilter({ type: 'withdrawal', q: p.name })} title={`Show payments to ${p.name}`}>
            <span className="spend-line-name">{p.name} <span className="muted">· {p.count}×</span></span>
            <Money amount={rs(p.amount)} precise interactive={false} />
          </button>
        ))
      )}
    </div>
  );
}

function Biggest({ a }: { a: Analysis }) {
  const { openTxn } = useTxn();
  return (
    <div className="card spend-card">
      <div className="spend-sub">Biggest spends</div>
      {a.biggest.length === 0 ? (
        <div className="muted spend-empty">Nothing spent.</div>
      ) : (
        <div className="spend-biggest">{a.biggest.map((t) => <TxnRow key={t.id} t={t} onClick={() => openTxn(t)} />)}</div>
      )}
    </div>
  );
}

const KIND_ICON: Record<string, string> = { bill: 'receipt', card: 'credit-card', emi: 'landmark', investment: 'trending-up' };

function Upcoming({ a }: { a: Analysis }) {
  return (
    <div className="card spend-card">
      <div className="spend-sub">Coming up · 30 days</div>
      {a.upcoming.length === 0 ? (
        <div className="muted spend-empty">No bills, card payments or EMIs due.</div>
      ) : (
        a.upcoming.map((u, i) => (
          <Link key={i} href={u.href} className="spend-line">
            <span className="spend-line-name">
              <Icon name={KIND_ICON[u.kind] ?? 'calendar'} size={13} /> {u.name}
              <span className="muted"> · {short(u.date)}</span>
            </span>
            <Money amount={rs(u.amount)} precise interactive={false} />
          </Link>
        ))
      )}
    </div>
  );
}
