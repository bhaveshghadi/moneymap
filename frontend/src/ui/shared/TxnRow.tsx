'use client';
import type { Txn } from '../lib/types';
import { counterparty, fmtDate, fmtForeign, ownAccount, rs, txnTitle } from '../lib/format';
import { Money } from '../primitives/Money';
import { CategoryGlyph } from '../primitives/CategoryGlyph';
import { Icon } from '../primitives/Icon';

export function TxnGlyph({ t, size = 38 }: { t: Txn; size?: number }) {
  if (t.type === 'transfer') return <CategoryGlyph icon="arrow-left-right" color="slate" size={size} />;
  if (t.category) return <CategoryGlyph icon={t.category.icon} color={t.category.color} size={size} />;
  return (
    <CategoryGlyph
      icon={t.type === 'deposit' ? 'arrow-down-to-line' : 'circle-help'}
      color={t.type === 'deposit' ? 'mint' : 'slate'}
      size={size}
    />
  );
}

export function TxnAmount({ t, size = 14.5 }: { t: Txn; size?: number }) {
  const pos = t.type === 'deposit';
  const sign = t.type === 'deposit' ? '+' : t.type === 'withdrawal' ? '−' : '';
  return (
    <span className={`amt ${pos ? 'pos' : ''}`} style={{ fontSize: size }}>
      {sign}
      <Money amount={rs(t.amount)} pos={pos} precise interactive={false} />
    </span>
  );
}

/** The account's balance after this row (a statement's Balance column), and whether the bank's
 * printed balance agrees. */
function RunningBalance({ t }: { t: Txn }) {
  const bal = t.balance_after as number;
  const ok = t.balance_ok;
  const title =
    ok === true
      ? 'Matches the balance on your bank statement'
      : ok === false
        ? 'Your statement shows a different balance here — a transaction before this one may be missing, doubled or have a different amount'
        : 'Balance after this transaction';
  return (
    <div className="muted" style={{ fontSize: 11.5, display: 'flex', alignItems: 'center', gap: 4, justifyContent: 'flex-end' }} title={title}>
      {ok === true && <Icon name="circle-check" size={12} color="var(--mint-600)" />}
      {ok === false && <Icon name="triangle-alert" size={12} color="var(--amber-600, #d97706)" />}
      <span>
        Bal <Money amount={rs(bal)} precise interactive={false} hideable />
      </span>
      {ok === false && t.statement_balance != null && (
        <span style={{ color: 'var(--amber-700, #b45309)' }}>
          · bank <Money amount={rs(t.statement_balance)} precise interactive={false} hideable />
        </span>
      )}
    </div>
  );
}

/** One `.txn` list row. */
/** "December 2026", or "Dec" (short). */
export function reportMonthName(iso: string, short = false): string {
  const [y, m] = iso.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-IN', short ? { month: 'short' } : { month: 'long', year: 'numeric' });
}

export function TxnRow({
  t,
  onClick,
  showDate = true,
}: {
  t: Txn;
  onClick: () => void;
  showDate?: boolean;
}) {
  const own = ownAccount(t);
  return (
    <button type="button" className="txn click rowbtn" onClick={onClick}>
      <TxnGlyph t={t} />
      <div className="txn-mid">
        {/* top: what kind of spending and from which account; below: what it was */}
        <div className="mer" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {t.type === 'transfer' ? counterparty(t) : t.category ? t.category.name : <span className="badge cau">Uncategorised</span>}
          {own && <span className="muted" style={{ fontWeight: 500 }}> · {own}</span>}
        </div>
        <div className="cat">
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>{txnTitle(t)}</span>
          {t.bill && <span className="badge coral">Bill · {t.bill.name}</span>}
          {t.foreign_currency && t.foreign_amount ? <span className="badge neutral" title="Paid in another currency">{fmtForeign(t.foreign_currency, t.foreign_amount)}</span> : null}
          {t.counts_for && (
            <span className="badge brand" title={`Counts for ${reportMonthName(t.counts_for)} in the month reports`}>
              <Icon name="calendar" size={11} /> {reportMonthName(t.counts_for, true)}
            </span>
          )}
          {t.tags.map((tag) => (
            <span key={tag} className="badge neutral">
              #{tag}
            </span>
          ))}
        </div>
      </div>
      <div style={{ textAlign: 'right', flexShrink: 0, marginLeft: 'auto' }}>
        <TxnAmount t={t} />
        {t.balance_after != null && <RunningBalance t={t} />}
        {showDate && (
          <div className="muted" style={{ fontSize: 11.5 }}>
            {fmtDate(t.date)}
          </div>
        )}
      </div>
    </button>
  );
}
