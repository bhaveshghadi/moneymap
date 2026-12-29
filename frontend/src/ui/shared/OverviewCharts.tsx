'use client';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useHidden } from '../contexts/MaskCtx';
import { qs } from '../lib/api';
import type { Budget, Overview, SavingsPlan } from '../lib/types';
import { dueText, fmtDate, monthLabel, monthRange, rs, shiftMonth } from '../lib/format';
import { Money } from '../primitives/Money';
import { Icon } from '../primitives/Icon';
import { CategoryGlyph } from '../primitives/CategoryGlyph';
import { SectionCard } from '../primitives/SectionCard';
import { EmptyState } from '../primitives/EmptyState';
import { GainText, dueWhen } from '../pages/Investments';
import { RULE_LABEL } from '../pages/SavingsPlan';
import { Donut, DONUT_TOP } from './Donut';
import { EmergencyBadge, coverText } from './EmergencyFundCard';
import { KIND_META } from './InvestmentForm';
import { Progress } from './Progress';

const inMonth = (type: 'deposit' | 'withdrawal', month: string) => `/transactions${qs({ type, ...monthRange(month) })}`;
const monthShort = (month: string) => monthLabel(month).slice(0, 3);
const dayShort = (month: string, day: number) => `${day} ${monthShort(month)}`;

/** Round values for the lines behind a chart: 0 and two or three steps, in paise. */
function ticks(max: number): number[] {
  const rupees = Math.max(1, max / 100);
  const mag = 10 ** Math.floor(Math.log10(rupees / 2));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => rupees / s <= 3) ?? 10 * mag;
  const n = Math.max(1, Math.ceil(rupees / step - 1e-9));
  return Array.from({ length: n + 1 }, (_, i) => i * step * 100);
}

/** ₹50k, ₹1.5L, ₹2Cr */
function tickText(paise: number): string {
  const r = paise / 100;
  const cut = (v: number) => String(Math.round(v * 100) / 100);
  if (r >= 1e7) return `₹${cut(r / 1e7)}Cr`;
  if (r >= 1e5) return `₹${cut(r / 1e5)}L`;
  if (r >= 1e3) return `₹${cut(r / 1e3)}k`;
  return `₹${cut(r)}`;
}

/** An amount for a label a screen reader reads; "hidden" while the eye is closed. */
function useSay(): (paise: number) => string {
  const masked = useHidden();
  return (paise) => (masked ? 'hidden' : '₹' + Math.round(rs(paise)).toLocaleString('en-IN'));
}

function Grid({ steps }: { steps: number[] }) {
  const masked = useHidden();
  const top = steps[steps.length - 1];
  return (
    <div className="ov-grid" aria-hidden>
      {steps.map((t) => (
        <div key={t} className="ov-gridline" style={{ bottom: `${(t / top) * 100}%` }}>
          <span>{masked && t > 0 ? '•••' : tickText(t)}</span>
        </div>
      ))}
    </div>
  );
}

function Key({ color, line, children }: { color: string; line?: boolean; children: ReactNode }) {
  return (
    <span className="ov-key">
      <i className={line ? 'line' : undefined} style={{ background: color }} aria-hidden /> {children}
    </span>
  );
}

const Amt = ({ v }: { v: number }) => <Money amount={rs(v)} interactive={false} sign={v < 0} />;

// ---------------------------------------------------------------- 1. income and spending

export function IncomeSpendingCard({ data }: { data: Overview }) {
  const say = useSay();
  const [over, setOver] = useState<number | null>(null);
  const steps = ticks(Math.max(...data.months.flatMap((m) => [m.income, m.spending])));
  const top = steps[steps.length - 1];
  const tip = over === null ? null : data.months[over];
  const bar = (month: string, what: 'Income' | 'Spending', v: number) => (
    <Link
      className="ov-bar"
      href={inMonth(what === 'Income' ? 'deposit' : 'withdrawal', month)}
      aria-label={`${what} in ${monthLabel(month)}: ${say(v)}`}
    >
      <i style={{ height: v ? `max(3px, ${(v / top) * 100}%)` : 0, background: what === 'Income' ? 'var(--viz-1)' : 'var(--viz-2)' }} />
    </Link>
  );
  return (
    <SectionCard title="Income and spending" action={{ label: 'Analysis', href: '/transactions?view=analysis' }} pad className="ov-card">
      <div className="ov-keys">
        <Key color="var(--viz-1)">Income</Key>
        <Key color="var(--viz-2)">Spending</Key>
      </div>
      {data.months.every((m) => !m.income && !m.spending) && <Nothing>Nothing recorded in these six months.</Nothing>}
      <div className="ov-plot" onPointerLeave={() => setOver(null)}>
        <Grid steps={steps} />
        <div className="ov-cols">
          {data.months.map((m, i) => (
            <div key={m.month} className={`ov-col${over === i ? ' on' : ''}`} onPointerEnter={() => setOver(i)} onFocus={() => setOver(i)} onBlur={() => setOver(null)}>
              {bar(m.month, 'Income', m.income)}
              {bar(m.month, 'Spending', m.spending)}
            </div>
          ))}
        </div>
        {tip && over !== null && (
          <Tip at={(over + 0.5) / data.months.length} title={monthLabel(tip.month)}>
            <div><Key color="var(--viz-1)">Income</Key> <Amt v={tip.income} /></div>
            <div><Key color="var(--viz-2)">Spending</Key> <Amt v={tip.spending} /></div>
            <div><span className="ov-key">{tip.income >= tip.spending ? 'Left over' : 'Overspent'}</span> <Amt v={Math.abs(tip.income - tip.spending)} /></div>
          </Tip>
        )}
      </div>
      <div className="ov-axis ov-axis-months" aria-hidden>
        {data.months.map((m) => <span key={m.month} className={m.month === data.month ? 'on' : undefined}>{monthShort(m.month)}</span>)}
      </div>
    </SectionCard>
  );
}

const Nothing = ({ children }: { children: ReactNode }) => <p className="muted ov-note">{children}</p>;

/** The box shown over a chart; `at` = 0 (left edge) to 1 (right edge). */
function Tip({ at, title, children }: { at: number; title: string; children: ReactNode }) {
  const side = at < 0.5 ? { left: `calc(${at * 100}% + 14px)` } : { right: `calc(${(1 - at) * 100}% + 14px)` };
  return (
    <div className="ov-tip-area" aria-hidden>
      <div className="ov-tip" style={side}>
        <b>{title}</b>
        {children}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- 2. where it went

export function WhereItWentCard({ data }: { data: Overview }) {
  const router = useRouter();
  const all = inMonth('withdrawal', data.month);
  const rows = data.by_category.slice(0, DONUT_TOP).map((c, i) => ({
    key: String(c.id ?? 'none'),
    label: c.name,
    amount: c.amount,
    color: `var(--viz-${i + 1})`,
    href: `/transactions${qs({ type: 'withdrawal', category: c.id ?? undefined, uncategorised: c.id === null ? 1 : undefined, ...monthRange(data.month) })}`,
  }));
  const rest = data.by_category.slice(DONUT_TOP);
  if (rest.length) {
    const amount = rest.reduce((s, c) => s + c.amount, 0);
    rows.push({ key: 'other', label: `Other (${rest.length})`, amount, color: 'var(--viz-other)', href: all });
  }
  return (
    <SectionCard title="Where it went" action={{ label: 'All spending', href: all }} pad className="ov-card">
      {rows.length === 0 ? (
        <EmptyState icon="shopping-bag" title={`No spending in ${monthLabel(data.month)}`} body="Expenses you record will be grouped by category here." />
      ) : (
        <div className="ov-where">
          <Donut
            total={data.spending}
            label={`Spending by category in ${monthLabel(data.month)}`}
            slices={rows.map((x) => ({ label: x.label, amount: x.amount, color: x.color, onClick: () => router.push(x.href) }))}
          />
          <div className="ov-rows">
            {rows.map((x) => (
              <Link key={x.key} href={x.href} className="ov-row">
                <span className="spend-dot" style={{ background: x.color }} aria-hidden />
                <span className="ov-row-name">{x.label}</span>
                <span className="muted">{Math.round((x.amount * 100) / Math.max(1, data.spending))}%</span>
                <span className="fig"><Amt v={x.amount} /></span>
              </Link>
            ))}
          </div>
        </div>
      )}
    </SectionCard>
  );
}

// ---------------------------------------------------------------- 3. spending pace

export function PaceCard({ data }: { data: Overview }) {
  const say = useSay();
  const masked = useHidden();
  const [over, setOver] = useState<number | null>(null); // the day pointed at, from 0
  const plot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // a touch leaves the box open; touching anywhere else closes it
    const close = (e: globalThis.PointerEvent) => {
      if (!plot.current?.contains(e.target as Node)) setOver(null);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);
  const now = data.pace;
  const before = data.pace_before;
  const prev = shiftMonth(data.month, -1);
  const days = Math.max(now.length, before.length, Number(monthRange(data.month).to.slice(8)));
  const steps = ticks(Math.max(now[now.length - 1] ?? 0, before[before.length - 1] ?? 0));
  const top = steps[steps.length - 1];
  const x = (i: number) => (i / (days - 1)) * 100;
  const y = (v: number) => 100 - (v / top) * 100;
  const path = (vals: number[]) => vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(2)},${y(v).toFixed(2)}`).join(' ');
  const last = now.length - 1;

  const move = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setOver(Math.min(days - 1, Math.max(0, Math.round(((e.clientX - box.left) / box.width) * (days - 1)))));
  };
  const key = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    setOver((d) => Math.min(days - 1, Math.max(0, (d ?? last) + step)));
  };
  const diff = last >= 0 && before.length ? now[last] - before[Math.min(last, before.length - 1)] : 0;
  const dot = (i: number, v: number, color: string) => <i className="ov-dot" style={{ left: `${x(i)}%`, top: `${y(v)}%`, background: color }} />;

  return (
    <SectionCard title="Spending pace" action={{ label: 'All spending', href: inMonth('withdrawal', data.month) }} pad className="ov-card">
      <div className="ov-keys">
        <Key color="var(--viz-2)" line>{monthLabel(data.month).split(' ')[0]}</Key>
        <Key color="var(--viz-prev)" line>{monthLabel(prev).split(' ')[0]}</Key>
      </div>
      {!now[last] && !before[before.length - 1] && <Nothing>No spending in these two months.</Nothing>}
      <div className="ov-plot">
        <Grid steps={steps} />
        <div
          ref={plot}
          className="ov-lines"
          role="img"
          tabIndex={0}
          aria-label={masked ? 'Spending day by day (amounts hidden)' : `Spending day by day. ${monthLabel(data.month)}: ${say(now[last] ?? 0)} by day ${last + 1}, ${say(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than ${monthLabel(prev)} by then.`}
          onPointerMove={move}
          onPointerDown={move}
          onPointerLeave={(e) => e.pointerType !== 'touch' && setOver(null)}
          onKeyDown={key}
          onBlur={() => setOver(null)}
        >
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
            <path d={path(before)} stroke="var(--viz-prev)" />
            <path d={path(now)} stroke="var(--viz-2)" />
          </svg>
          {over !== null && <span className="ov-cross" style={{ left: `${x(over)}%` }} />}
          {over !== null && over < before.length && dot(over, before[over], 'var(--viz-prev)')}
          {over === null ? last >= 0 && dot(last, now[last], 'var(--viz-2)') : over <= last && dot(over, now[over], 'var(--viz-2)')}
        </div>
        {over !== null && (
          <Tip at={over / (days - 1)} title={`By day ${over + 1}`}>
            {over <= last && <div><Key color="var(--viz-2)" line>{dayShort(data.month, over + 1)}</Key> <Amt v={now[over]} /></div>}
            {over < before.length && <div><Key color="var(--viz-prev)" line>{dayShort(prev, over + 1)}</Key> <Amt v={before[over]} /></div>}
          </Tip>
        )}
      </div>
      <div className="ov-axis" aria-hidden>
        {[1, 8, 15, 22, days].map((d) => <span key={d} style={{ left: `${x(d - 1)}%` }}>{d}</span>)}
      </div>
    </SectionCard>
  );
}

// ---------------------------------------------------------------- 4. what you own and owe

interface Part {
  label: string;
  amount: number;
  color: string;
  href: string;
  sub?: ReactNode;
}

export function OwnOweCard({ data }: { data: Overview }) {
  const say = useSay();
  const bank = data.accounts.reduce((s, a) => s + Math.max(0, a.balance), 0);
  const overdrawn = data.accounts.reduce((s, a) => s + Math.max(0, -a.balance), 0);
  const gain = data.investments_value - data.investments_invested;
  const own: Part[] = [
    {
      label: 'Investments',
      amount: data.investments_value,
      color: 'var(--viz-1)',
      href: '/investments',
      sub: data.investments_count > 0 && <GainText gain={gain} pct={data.investments_invested > 0 ? (gain * 100) / data.investments_invested : null} />,
    },
    { label: 'Bank and cash', amount: bank, color: 'var(--viz-3)', href: '/accounts' },
    { label: 'Paid extra on cards', amount: Math.max(0, -data.cards_owed), color: 'var(--viz-other)', href: '/credit-cards' },
  ].filter((p) => p.amount > 0);
  const owe: Part[] = [
    { label: 'Loans', amount: data.loans_owed, color: 'var(--viz-4)', href: '/loans' },
    { label: 'Cards', amount: Math.max(0, data.cards_owed), color: 'var(--viz-5)', href: '/credit-cards' },
    { label: 'Kept for others', amount: data.kept, color: 'var(--viz-2)', href: '/people' },
    { label: 'Overdrawn accounts', amount: overdrawn, color: 'var(--viz-other)', href: '/accounts' },
  ].filter((p) => p.amount > 0);
  const sum = (ps: Part[]) => ps.reduce((s, p) => s + p.amount, 0);
  const max = Math.max(1, sum(own), sum(owe));
  const block = (title: string, parts: Part[], none: string) => (
    <div className="ov-stack">
      <div className="ov-stack-head">
        <span>{title}</span>
        <span className="fig"><Amt v={sum(parts)} /></span>
      </div>
      {parts.length === 0 ? (
        <div className="muted" style={{ fontSize: 13 }}>{none}</div>
      ) : (
        <>
          <div className="ov-stack-bar" style={{ width: `${(sum(parts) / max) * 100}%` }} aria-hidden>
            {parts.map((p) => <Link key={p.label} href={p.href} tabIndex={-1} title={`${p.label}: ${say(p.amount)}`} style={{ flexGrow: p.amount, background: p.color }} />)}
          </div>
          <div className="ov-rows">
            {parts.map((p) => (
              <Link key={p.label} href={p.href} className="ov-row">
                <span className="spend-dot" style={{ background: p.color }} aria-hidden />
                <span className="ov-row-name">{p.label}{p.sub && <small>{p.sub}</small>}</span>
                <span className="fig"><Amt v={p.amount} /></span>
              </Link>
            ))}
          </div>
        </>
      )}
    </div>
  );
  return (
    <SectionCard title="What you own and owe" action={{ label: 'Accounts', href: '/accounts' }} pad className="ov-card">
      {block('You own', own, 'Nothing yet.')}
      {block('You owe', owe, 'Nothing on cards or loans.')}
    </SectionCard>
  );
}

// ---------------------------------------------------------------- 5. coming up

interface Due {
  key: string;
  date: string;
  name: string;
  sub: ReactNode;
  amount: number;
  incoming?: boolean;
  overdue: boolean;
  icon: string;
  color: string;
  href: string;
}

const MONEY_IN = ['matures', 'due_back', 'payout']; // investment dues that bring money to you
const DUES_SHOWN = 6;

function duesOf(data: Overview): Due[] {
  return [
    ...data.card_dues.map((d) => ({
      key: `card-${d.card_id}-${d.due_date}`, date: d.due_date, name: `${d.name}${d.last4 ? ` ··${d.last4}` : ''}`, amount: d.amount,
      sub: <span>Card · {dueText(d.due_date)}{d.min_due > 0 && <> · minimum <Amt v={d.min_due} /></>}</span>,
      overdue: d.status === 'overdue', icon: 'credit-card', color: 'purple', href: `/credit-cards/${d.card_id}`,
    })),
    ...data.loan_dues.map((d) => ({
      key: `loan-${d.loan_id}`, date: d.date, name: d.name, amount: d.amount, sub: `EMI ${d.n} of ${d.tenure} · ${dueText(d.date)}`,
      overdue: d.overdue, icon: 'hand-coins', color: 'coral', href: `/loans/${d.loan_id}`,
    })),
    ...data.upcoming_bills.map((d) => ({
      key: `bill-${d.bill_id}`, date: d.due, name: d.name, amount: d.expected, sub: `Bill · ${dueText(d.due)}`,
      overdue: d.status === 'overdue', icon: 'receipt-text', color: 'coral', href: `/transactions?bill=${d.bill_id}`,
    })),
    ...data.investment_dues.map((d) => ({
      key: `inv-${d.account_id}-${d.what}-${d.date}`, date: d.date, name: d.name, amount: d.amount, sub: dueWhen(d), incoming: MONEY_IN.includes(d.what),
      overdue: d.overdue, icon: KIND_META[d.kind].icon, color: KIND_META[d.kind].color, href: `/investments/${d.account_id}`,
    })),
  ].sort((a, b) => a.date.localeCompare(b.date));
}

export function ComingUpCard({ data }: { data: Overview }) {
  const [all, setAll] = useState(false);
  const dues = duesOf(data);
  const total = (incoming: boolean) => dues.filter((d) => Boolean(d.incoming) === incoming).reduce((s, d) => s + d.amount, 0);
  const shown = all ? dues : dues.slice(0, DUES_SHOWN);
  return (
    <SectionCard title={<>Coming up, next 30 days{total(false) > 0 && <>: <Amt v={total(false)} /></>}</>} className="ov-card ov-due">
      {dues.length === 0 ? (
        <EmptyState icon="calendar-check" title="Nothing due" body="Card payments, bills, loan EMIs and investment dates show up here." />
      ) : (
        <>
          {total(true) > 0 && <p className="muted ov-note">You also get about <Amt v={total(true)} /> from investments.</p>}
          {shown.map((d) => (
            <Link key={d.key} href={d.href} className="txn click" style={{ textDecoration: 'none' }}>
              <CategoryGlyph icon={d.icon} color={d.overdue ? 'red' : d.color} size={34} />
              <div className="txn-mid">
                <div className="mer">{d.name}</div>
                <div className="cat">{d.sub}</div>
              </div>
              <div className="ov-due-amt">
                <span className={`amt${d.incoming ? ' pos' : ''}`}>{d.incoming && '+'}<Money amount={rs(d.amount)} pos={d.incoming} interactive={false} /></span>
                {d.overdue ? (
                  <span className="badge red"><Icon name="circle-alert" size={11} /> Overdue</span>
                ) : (
                  <span className="muted">{fmtDate(d.date).slice(0, 6)}</span>
                )}
              </div>
            </Link>
          ))}
          {dues.length > DUES_SHOWN && (
            <button type="button" className="ov-more" onClick={() => setAll(!all)} aria-expanded={all}>
              {all ? 'Show fewer' : `Show all ${dues.length}`} <Icon name={all ? 'chevron-up' : 'chevron-down'} size={14} />
            </button>
          )}
        </>
      )}
    </SectionCard>
  );
}

// ---------------------------------------------------------------- 6. budgets and goals

const BUDGETS_SHOWN = 5;

export function BudgetsGoalsCard({ data, plan }: { data: Overview; plan: SavingsPlan | null }) {
  const over = (b: Budget) => b.limit !== null && b.spent > b.limit;
  const budgets = [...data.budgets].sort((a, b) => Number(over(b)) - Number(over(a))); // over budget first
  const more = budgets.length - BUDGETS_SHOWN;
  const e = data.emergency;
  const showPlan = plan !== null && plan.income_used > 0;
  return (
    <SectionCard title="Budgets and goals" action={{ label: 'Budgets', href: '/budgets' }} pad className="ov-card">
      {budgets.length === 0 && !e && !showPlan && (
        <EmptyState icon="target" title="No budgets yet" body="Set a monthly amount for a few categories and watch them here." action={{ label: 'Add a budget', href: '/budgets' }} />
      )}
      {budgets.slice(0, BUDGETS_SHOWN).map((b) => (
        <Link key={b.id} href={`/transactions${qs({ budget: b.id, ...monthRange(data.month) })}`} className="ov-goal">
          <div className="ov-goal-top">
            <b>{b.name}</b>
            <span>
              <span className="fig"><Amt v={b.spent} /></span>
              {b.limit !== null && <span className="muted"> of <Amt v={b.limit} /></span>}
            </span>
          </div>
          {b.limit !== null && <Progress value={b.spent} max={b.limit} />}
          {b.limit !== null && over(b) ? (
            <div className="ov-goal-sub bad"><Icon name="triangle-alert" size={13} /> Over by <Amt v={b.spent - b.limit} /></div>
          ) : (
            <div className="ov-goal-sub muted">{b.limit ? `${Math.round((b.spent * 100) / b.limit)}% used` : 'No amount set'}</div>
          )}
        </Link>
      ))}
      {more > 0 && <Link href="/budgets" className="ov-more">{more} more budget{more === 1 ? '' : 's'}</Link>}
      {e && (
        <Link href="/piggy-banks" className="ov-goal">
          <div className="ov-goal-top">
            <b>Emergency fund <EmergencyBadge status={e.status} /></b>
            <span><span className="fig"><Amt v={e.saved} /></span><span className="muted"> of <Amt v={e.target} /></span></span>
          </div>
          <Progress value={e.saved} max={e.target} savings />
          <div className="ov-goal-sub muted">{coverText(e.covered_months, e.months_cover)}</div>
        </Link>
      )}
      {showPlan && <PlanBar p={plan} />}
    </SectionCard>
  );
}

/** Needs / wants / savings as one bar, against the rule, with the most important suggestion. */
function PlanBar({ p }: { p: SavingsPlan }) {
  const rows =
    p.settings.needs === null
      ? [{ label: 'Spending', s: p.spending, color: 'var(--viz-2)', saving: false }, { label: 'Savings', s: p.savings, color: 'var(--viz-3)', saving: true }]
      : [
          { label: 'Needs', s: p.needs, color: 'var(--viz-1)', saving: false },
          { label: 'Wants', s: p.wants, color: 'var(--viz-2)', saving: false },
          { label: 'Savings', s: p.savings, color: 'var(--viz-3)', saving: true },
        ];
  const top = p.suggestions[0];
  return (
    <Link href="/savings-plan" className="ov-goal">
      <div className="ov-goal-top">
        <b>Savings plan</b>
        <span className="muted">{RULE_LABEL[p.settings.rule]}</span>
      </div>
      <div className="ov-plan-bar" aria-hidden>
        {rows.filter((r) => r.s.amount > 0).map((r) => <i key={r.label} style={{ flexGrow: r.s.amount, background: r.color }} />)}
      </div>
      <div className="ov-plan-keys">
        {rows.map(({ label, s, color, saving }) => {
          const off = s.diff !== null && (saving ? s.diff < 0 : s.diff > 0);
          return (
            <span key={label}>
              <Key color={color}>{label} <b>{s.pct !== null ? `${Math.round(s.pct)}%` : '—'}</b></Key>
              {s.target_pct !== null && (
                <span className={off ? 'bad' : 'muted'}>
                  {off && <Icon name="triangle-alert" size={11} />} {off ? (saving ? 'under' : 'over') : 'target'} {s.target_pct}%
                </span>
              )}
            </span>
          );
        })}
      </div>
      {top && (
        <div className={`ov-goal-sub ${top.tone === 'warn' ? 'warn' : top.tone === 'good' ? 'good' : 'muted'}`}>
          <Icon name={top.tone === 'warn' ? 'triangle-alert' : top.tone === 'good' ? 'circle-check' : 'info'} size={13} /> {top.title}
        </div>
      )}
    </Link>
  );
}
