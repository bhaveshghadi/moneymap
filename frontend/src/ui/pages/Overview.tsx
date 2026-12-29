'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useApi } from '../contexts/ShellCtx';
import { useTxn } from '../contexts/TxnCtx';
import type { Guide, Overview, SavingsPlan } from '../lib/types';
import { currentMonth, fmtDate, monthLabel, rs, shiftMonth } from '../lib/format';
import { Money } from '../primitives/Money';
import { StatCard } from '../primitives/StatCard';
import { SectionCard } from '../primitives/SectionCard';
import { Skeleton } from '../primitives/Skeleton';
import { EmptyState } from '../primitives/EmptyState';
import { ErrorState } from '../primitives/ErrorState';
import { Icon } from '../primitives/Icon';
import { TxnRow } from '../shared/TxnRow';
import { BudgetsGoalsCard, ComingUpCard, IncomeSpendingCard, OwnOweCard, PaceCard, WhereItWentCard } from '../shared/OverviewCharts';
import { PageHelp } from '../shared/PageHelp';

/** Dashboard: balances right now + how the chosen month is going. */
export function OverviewPage() {
  const [month, setMonth] = useState(currentMonth());
  const { data, error, loading, reload } = useApi<Overview>(`/overview?month=${month}`);
  const plan = useApi<SavingsPlan>(`/savings-plan?month=${month}`);
  const guide = useApi<Guide>('/guide');
  const router = useRouter();
  // first sign-in: open the start-up guide (once per browser session, until it's hidden or finished)
  useEffect(() => {
    if (guide.data?.setup_page) {
      router.replace('/welcome'); // a new install that hasn't finished (or put off) the setup page
      return;
    }
    if (!guide.data?.show_first) return;
    try {
      if (sessionStorage.getItem('mm-guide-opened')) return;
      sessionStorage.setItem('mm-guide-opened', '1');
    } catch {
      return;
    }
    router.replace('/guide');
  }, [guide.data, router]);
  const { openTxn, quickAdd } = useTxn();

  const head = (
    <div className="page-head">
      <div>
        <h1>Overview <PageHelp id="overview" /></h1>
        <p>Balances right now, and how {monthLabel(month)} is going.</p>
      </div>
      <div className="actions">
        <div className="month-nav">
          <button className="icon-btn" aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))}>
            <Icon name="chevron-left" size={18} />
          </button>
          <span className="lbl">{monthLabel(month)}</span>
          <button className="icon-btn" aria-label="Next month" onClick={() => setMonth(shiftMonth(month, 1))} disabled={month >= currentMonth()}>
            <Icon name="chevron-right" size={18} />
          </button>
        </div>
      </div>
    </div>
  );

  if (error) {
    return (
      <div className="content-wrap fade-in ov">
        {head}
        <div className="card">
          <ErrorState message={error} onRetry={reload} />
        </div>
      </div>
    );
  }

  if (!data || (loading && !data)) {
    return (
      <div className="content-wrap ov">
        {head}
        <div className="grid-4 stat-grid">
          <Skeleton variant="stat" count={4} />
        </div>
        <div className="grid-2">
          <Skeleton variant="block" height={260} count={2} />
        </div>
      </div>
    );
  }

  if (data.accounts.length === 0 && data.transaction_count === 0) {
    return (
      <div className="content-wrap fade-in ov">
        {head}
        <div className="card">
          <EmptyState
            icon="landmark"
            title="Start by adding an account"
            body="Add your bank accounts and cash with what's in them today. Then record transactions against them."
            action={{ label: 'Add an account', href: '/accounts?new=asset' }}
          />
        </div>
      </div>
    );
  }

  const left = data.income - data.spending;
  const savingsRate = data.income > 0 ? Math.round((left / data.income) * 100) : null;
  const isCurrent = month === currentMonth();

  return (
    <div className="content-wrap fade-in ov">
      {head}

      <div className="grid-4 stat-grid ov-stats">
        <StatCard
          lbl="Net worth"
          icon="scale"
          val={<Money amount={rs(data.net_worth)} precise pos={data.net_worth >= 0} sign={data.net_worth < 0} />}
          fit={rs(Math.abs(data.net_worth)).toLocaleString('en-IN', { minimumFractionDigits: 2 }).length + 2}
          sub={<NetWorthChange data={data} />}
        />
        <StatCard
          lbl="Income"
          icon="arrow-down-to-line"
          val={<Money amount={rs(data.income)} compact pos />}
          sub={<Compared now={data.income} before={data.before.income} through={data.before.through} current={isCurrent} />}
        />
        <StatCard
          lbl="Spending"
          icon="arrow-up-from-line"
          val={<Money amount={rs(data.spending)} compact />}
          sub={<Compared now={data.spending} before={data.before.spending} through={data.before.through} current={isCurrent} />}
        />
        <StatCard
          lbl="Left over"
          icon="piggy-bank"
          val={<Money amount={rs(left)} compact sign pos={left >= 0} />}
          sub={
            savingsRate === null
              ? 'No income this month'
              : left >= 0
                ? `You kept ${savingsRate}% of your income`
                : 'Spent more than earned'
          }
        />
      </div>

      <div className="ov-cards">
        <IncomeSpendingCard data={data} />
        <WhereItWentCard data={data} />
        <PaceCard data={data} />
        <OwnOweCard data={data} />
        {isCurrent && <ComingUpCard data={data} />}
        <BudgetsGoalsCard data={data} plan={plan.data ?? null} />
      </div>

      <SectionCard title="Recent activity" action={{ label: 'All transactions', href: '/transactions' }}>
        {data.recent.length === 0 ? (
          <EmptyState icon="arrow-left-right" title="No transactions yet" body="Record your first expense, income or transfer." action={{ label: 'Add transaction', onClick: () => quickAdd() }} />
        ) : (
          data.recent.map((t) => <TxnRow key={t.id} t={t} onClick={() => openTxn(t)} />)
        )}
      </SectionCard>
    </div>
  );
}

/** "₹11,800 less than by 24 Nov" (this month), "₹2,000 more than in October" (a finished one). */
function Compared({ now, before, through, current }: { now: number; before: number; through: string; current: boolean }) {
  if (!now && !before) return <>Nothing yet</>;
  const when = current ? `by ${fmtDate(through).slice(0, 6)}` : `in ${monthLabel(through.slice(0, 7)).split(' ')[0]}`;
  if (now === before) return <>Same as {when}</>;
  return (
    <>
      <Money amount={rs(Math.abs(now - before))} interactive={false} /> {now > before ? 'more' : 'less'} than {when}
    </>
  );
}

/** How net worth moved this month; until a day has been kept, what it's made of. */
function NetWorthChange({ data }: { data: Overview }) {
  const { net_worth_before: before, net_worth_since: since } = data;
  if (before === null || since === null) {
    const owed = data.cards_owed + data.loans_owed + data.kept;
    return owed > 0 ? <>After <Money amount={rs(owed)} interactive={false} /> owed{data.kept > 0 && ' or kept for others'}</> : <>What you have today</>;
  }
  const change = data.net_worth - before;
  // kept in the last days before this month = "this month"; otherwise say since when
  const when = since < `${data.month}-01` && since >= `${shiftMonth(data.month, -1)}-25` ? 'this month' : `since ${fmtDate(since).slice(0, 6)}`;
  if (change === 0) return <>No change {when}</>;
  return (
    <>
      <Icon name={change > 0 ? 'trending-up' : 'trending-down'} size={13} style={{ verticalAlign: '-2px' }} /> {change > 0 ? 'Up' : 'Down'}{' '}
      <Money amount={rs(Math.abs(change))} interactive={false} /> {when}
    </>
  );
}
