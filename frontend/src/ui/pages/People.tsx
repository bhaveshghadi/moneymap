'use client';
import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import type { Investment, Kept, People } from '../lib/types';
import { fmtDate, rs } from '../lib/format';
import { useApi } from '../contexts/ShellCtx';
import { StayProvider } from '../contexts/StayCtx';
import { Button } from '../primitives/Button';
import { CategoryGlyph } from '../primitives/CategoryGlyph';
import { ErrorState } from '../primitives/ErrorState';
import { Money } from '../primitives/Money';
import { Skeleton } from '../primitives/Skeleton';
import { StatCard } from '../primitives/StatCard';
import { InvestmentForm } from '../shared/InvestmentForm';
import { KeptDetails, KeptForm, KeptLink, KeptMove, type KeptAction } from '../shared/KeptMoney';
import { PageHelp } from '../shared/PageHelp';
import { MoveDialog } from './InvestmentDetail';
import { dueWhen } from './Investments';

const amt = (p: number) => <Money amount={rs(p)} interactive={false} />;
/** Nothing left to come back (`value` keeps the interest still to come, when they pay any). */
const settled = (i: Investment) => i.status === 'closed' || (i.still_out === 0 && i.value === 0);

type Open =
  | null
  | { what: 'lend' }
  | { what: 'keep' }
  | { what: 'repaid'; inv: Investment }
  // `from`: opened from its details, which come back when this closes
  | { what: 'kept'; kept: Kept; action?: KeptAction; from?: boolean };

/** Money between you and people: what you lent, and what you're keeping for them. */
export function PeoplePage() {
  const { data, error, reload } = useApi<People>('/people');
  const [open, setOpen] = useState<Open>(null);
  const [done, setDone] = useState(false);
  const close = () => setOpen(null);

  const lent = data?.lent ?? [];
  const kept = data?.kept ?? [];
  const finished = [lent.filter(settled), kept.filter((k) => k.keeping === 0)] as const;
  const count = finished[0].length + finished[1].length;
  const extra = lent.reduce((s, i) => s + i.extra, 0);
  const names = [...new Set([...lent.map((i) => i.person ?? ''), ...kept.map((k) => k.person)])].filter(Boolean);
  const lentRows = (list: Investment[]) => list.map((i) => <LentRow key={i.id} i={i} onRepaid={() => setOpen({ what: 'repaid', inv: i })} />);
  const keptRows = (list: Kept[]) =>
    list.map((k) => (
      <KeptRow key={k.id} k={k} onOpen={() => setOpen({ what: 'kept', kept: k })} onBack={() => setOpen({ what: 'kept', kept: k, action: 'out' })} />
    ));

  const forKept = open?.what === 'kept' ? open : null;
  // the numbers on the page, once a change has been saved
  const current = forKept ? kept.find((k) => k.id === forKept.kept.id) ?? forKept.kept : null;
  const back = () => setOpen(forKept?.from && current ? { what: 'kept', kept: current } : null);

  return (
    <div className="content-wrap fade-in">
      <div className="page-head">
        <div>
          <h1>People <PageHelp id="people" /></h1>
          <p>Money you lent, and money you&apos;re keeping for someone. Neither is your spending or income.</p>
        </div>
        <div className="actions">
          <Button variant="secondary" icon="handshake" onClick={() => setOpen({ what: 'keep' })}>Keep money</Button>
          <Button variant="primary" icon="hand-coins" onClick={() => setOpen({ what: 'lend' })}>Lend money</Button>
        </div>
      </div>

      {error ? (
        <div className="card"><ErrorState message={error} onRetry={reload} /></div>
      ) : !data ? (
        <>
          <div className="grid-2e stat-grid"><Skeleton variant="stat" count={2} /></div>
          <Skeleton variant="block" height={240} />
        </>
      ) : (
        <>
          <div className={`${extra > 0 ? 'grid-3' : 'grid-2e'} stat-grid`}>
            <StatCard lbl="To come back to you" icon="hand-coins" val={<Money amount={rs(data.to_come_back)} compact />} sub="Counted in your net worth" />
            <StatCard lbl="You're keeping for others" icon="handshake" val={<Money amount={rs(data.keeping)} compact />} sub="In your accounts, but taken off your net worth" />
            {extra > 0 && <StatCard lbl="Extra you got back" icon="gift" val={<Money amount={rs(extra)} compact pos />} sub="More than you lent, counted as income" />}
          </div>
          <div className="grid-2e people-lists">
            <Section title="Money you lent" none="Nobody owes you money." rows={lentRows(lent.filter((i) => !settled(i)))} />
            <Section title="Money you're keeping" none="You aren't keeping money for anyone." rows={keptRows(kept.filter((k) => k.keeping !== 0))} />
          </div>
          {count > 0 && (
            <div style={{ marginTop: 16 }}>
              <Button variant="ghost" size="sm" onClick={() => setDone((x) => !x)}>{done ? 'Hide' : 'Show'} {count} finished</Button>
              {done && <div className="card" style={{ marginTop: 8 }}>{lentRows(finished[0])}{keptRows(finished[1])}</div>}
            </div>
          )}
        </>
      )}

      {open?.what === 'lend' && <StayProvider><InvestmentForm kind="lent" onClose={close} /></StayProvider>}
      {open?.what === 'repaid' && <MoveDialog inv={open.inv} direction="out" onClose={close} />}
      {open?.what === 'keep' && <KeptForm people={names} onClose={close} />}
      {forKept && current && !forKept.action && <KeptDetails id={current.id} onClose={close} onAction={(action) => setOpen({ what: 'kept', kept: current, action, from: true })} />}
      {forKept?.action && current && (forKept.action === 'in' || forKept.action === 'out') && <KeptMove kept={current} direction={forKept.action} onClose={back} />}
      {forKept?.action === 'edit' && current && <KeptForm kept={current} people={names} onClose={back} onDeleted={close} />}
      {forKept?.action === 'link' && current && <KeptLink kept={current} onClose={back} />}
    </div>
  );
}

function Section({ title, none, rows }: { title: string; none: string; rows: ReactNode[] }) {
  return (
    <div className="card">
      <div className="inv-group-head"><span>{title}</span></div>
      {rows.length ? rows : <div className="muted" style={{ padding: '6px 18px 18px', fontSize: 13.5 }}>{none}</div>}
    </div>
  );
}

function LentRow({ i, onRepaid }: { i: Investment; onRepaid: () => void }) {
  const back = i.money_out - i.extra;
  const over = Math.max(0, -i.still_out);
  const finished = settled(i);
  return (
    <div className="people-row">
      <Link href={`/investments/${i.id}`} className="people-open">
        <CategoryGlyph icon="hand-coins" color="amber" size={36} />
        <span className="mid">
          <span className="nm">{i.person ?? i.name}</span>
          <span className="sub">
            {i.start_date && <span>Lent {amt(i.money_in)} on {fmtDate(i.start_date)}</span>}
            {!finished && back > 0 && over === 0 && <span>{amt(back)} is back</span>}
            {i.extra > 0 && <span className="badge mint">{amt(i.extra)} extra</span>}
            {over > 0 && <span className="badge cau">{amt(over)} extra to record</span>}
            {!finished && i.next_due && <span className={`badge ${i.next_due.overdue ? 'red' : 'neutral'}`}>{dueWhen(i.next_due)}</span>}
          </span>
        </span>
      </Link>
      <div className="people-end">
        <span className="figure">{finished ? <span className="badge neutral">All back</span> : amt(Math.max(0, i.still_out))}</span>
        {!finished && over === 0 && <Button variant="secondary" size="sm" onClick={onRepaid}>Got it back</Button>}
      </div>
    </div>
  );
}

function KeptRow({ k, onOpen, onBack }: { k: Kept; onOpen: () => void; onBack: () => void }) {
  return (
    <div className="people-row">
      <button type="button" className="people-open" onClick={onOpen}>
        <CategoryGlyph icon="handshake" color="indigo" size={36} />
        <span className="mid">
          <span className="nm">{k.person}</span>
          <span className="sub">
            {k.since && <span>Since {fmtDate(k.since)}</span>}
            {k.keeping > 0 && k.given_back > 0 && <span>{amt(k.given_back)} given back</span>}
            {k.keeping < 0 && <span className="badge red">Gave back too much</span>}
            {k.keeping > 0 && k.return_by && <span className={`badge ${k.overdue ? 'red' : 'neutral'}`}>Give back by {fmtDate(k.return_by)}</span>}
          </span>
        </span>
      </button>
      <div className="people-end">
        <span className="figure">{k.keeping === 0 ? <span className="badge neutral">All given back</span> : amt(Math.abs(k.keeping))}</span>
        {k.keeping > 0 && <Button variant="secondary" size="sm" onClick={onBack}>Give back</Button>}
      </div>
    </div>
  );
}
