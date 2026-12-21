'use client';
import { useState } from 'react';
import Link from 'next/link';
import type { GroceryPurchase, Txn } from '../lib/types';
import { useApi } from '../contexts/ShellCtx';
import { ACCOUNT_TYPE_LABEL, fmtDate, fmtForeign, txnTitle } from '../lib/format';
import { Dialog } from '../primitives/Dialog';
import { Button } from '../primitives/Button';
import { Icon } from '../primitives/Icon';
import { DrawerHead } from './DrawerHead';
import { PurchaseItemsDialog, fmtQty } from './Groceries';
import { TxnAmount, TxnGlyph, reportMonthName } from './TxnRow';

const TYPE_LABEL = { withdrawal: 'Expense', deposit: 'Income', transfer: 'Transfer' } as const;

/** Who was paid / who paid you; null when it's only a stand-in (the category's name, "Spending", "Income"). */
function payee(t: Txn): string | null {
  const name = (t.type === 'withdrawal' ? t.destination : t.source).name;
  const stand = [t.category?.name, 'Spending', 'Income'].filter(Boolean).map((n) => n!.toLowerCase());
  return stand.includes(name.toLowerCase()) ? null : name;
}

/** Read-only transaction detail. */
export function TxnDrawer({ txn: t, onClose, onEdit }: { txn: Txn; onClose: () => void; onEdit: () => void }) {
  const sms = !!t.gmail?.id.startsWith('sms-'); // recorded from a bank SMS your phone sent
  return (
    <Dialog onClose={onClose} label={`Transaction: ${txnTitle(t)}`}>
      <DrawerHead title={txnTitle(t)} sub={`${TYPE_LABEL[t.type]} · ${fmtDate(t.date)}`} lead={<TxnGlyph t={t} size={42} />} />
      <div className="drawer-body">
        <div className="card card-pad" style={{ marginBottom: 16, textAlign: 'center' }}>
          <div className="muted" style={{ fontSize: 12, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            Amount
          </div>
          <div className="doc-amt" style={{ marginTop: 6 }}>
            <TxnAmount t={t} size={26} />
          </div>
        </div>
        <div>
          {t.type !== 'deposit' && (
          <div className="kv">
            <span className="k">{t.type === 'withdrawal' ? 'Paid from' : 'From'}</span>
            <span className="v">
              <Link href={`/transactions?account=${t.source.id}`} onClick={onClose}>{t.source.name}</Link>
              <div className="muted" style={{ fontWeight: 400, fontSize: 12 }}>{ACCOUNT_TYPE_LABEL[t.source.type]}</div>
            </span>
          </div>
          )}
          {t.type !== 'withdrawal' && (
          <div className="kv">
            <span className="k">{t.type === 'deposit' ? 'Into' : 'To'}</span>
            <span className="v">
              <Link href={`/transactions?account=${t.destination.id}`} onClick={onClose}>{t.destination.name}</Link>
              <div className="muted" style={{ fontWeight: 400, fontSize: 12 }}>{ACCOUNT_TYPE_LABEL[t.destination.type]}</div>
            </span>
          </div>
          )}
          {t.type !== 'transfer' && (
            <div className="kv">
              <span className="k">{t.type === 'withdrawal' ? 'Paid to' : 'Received from'}</span>
              <span className="v">{payee(t) ?? <span className="muted">—</span>}</span>
            </div>
          )}
          <div className="kv">
            <span className="k">Category</span>
            <span className="v">
              {t.category ? (
                <Link href={`/transactions?category=${t.category.id}`} onClick={onClose}>{t.category.name}</Link>
              ) : (
                <span className="muted">—</span>
              )}
            </span>
          </div>
          {t.type === 'withdrawal' && (
            <div className="kv">
              <span className="k">Bill</span>
              <span className="v">
                {t.bill ? (
                  <Link href={`/transactions?bill=${t.bill.id}`} onClick={onClose}>
                    {t.bill.name}
                  </Link>
                ) : (
                  <span className="muted">—</span>
                )}
              </span>
            </div>
          )}
          {t.type === 'withdrawal' && (
            <div className="kv">
              <span className="k">Budget</span>
              <span className="v">
                {t.budget ? (
                  <Link href={`/transactions?budget=${t.budget.id}`} onClick={onClose}>
                    {t.budget.name}
                  </Link>
                ) : (
                  <span className="muted">—</span>
                )}
              </span>
            </div>
          )}
          <div className="kv">
            <span className="k">Tags</span>
            <span className="v" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
              {t.tags.length ? (
                t.tags.map((tag) => (
                  <Link key={tag} href={`/transactions?tag=${encodeURIComponent(tag)}`} onClick={onClose} className="badge neutral" style={{ textDecoration: 'none' }}>
                    #{tag}
                  </Link>
                ))
              ) : (
                <span className="muted">—</span>
              )}
            </span>
          </div>
          <div className="kv">
            <span className="k">Date</span>
            <span className="v">{fmtDate(t.date)}</span>
          </div>
          {t.foreign_currency && t.foreign_amount ? (
            <div className="kv">
              <span className="k">Paid in</span>
              <span className="v">
                {fmtForeign(t.foreign_currency, t.foreign_amount)}
                <div className="muted" style={{ fontWeight: 400, fontSize: 12 }}>
                  1 {t.foreign_currency} = ₹{(t.amount / t.foreign_amount).toFixed(2)}
                </div>
              </span>
            </div>
          ) : null}
          {t.counts_for && (
            <div className="kv">
              <span className="k">Counts for</span>
              <span className="v">
                {reportMonthName(t.counts_for)}
                <div className="muted" style={{ fontWeight: 400, fontSize: 12 }}>in Overview, Budgets and Analysis</div>
              </span>
            </div>
          )}
        </div>
        {t.gmail && (
          <div style={{ marginTop: 18 }}>
            <div className="sb-section" style={{ padding: '0 0 8px' }}>{sms ? 'Source SMS' : 'Source email'}</div>
            <div className="doc">
              <div className="doc-bar">
                <Icon name={sms ? 'message-square' : 'mail'} size={15} color="var(--red-500)" />
                <span>{sms ? 'SMS' : 'Gmail'}</span>
                <Link href={`/inbox?open=${encodeURIComponent(t.gmail.id)}`} className="prov" style={{ marginLeft: 'auto' }} onClick={onClose}>
                  Open in Inbox <Icon name="arrow-right" size={12} />
                </Link>
              </div>
              <div className="doc-meta">
                <div className="from">{t.gmail.from_addr}</div>
                {!sms && <div className="subj">{t.gmail.subject}</div>}
              </div>
            </div>
          </div>
        )}
        {t.type === 'withdrawal' && <GroceryItems t={t} />}
        {t.notes && (
          <div className="note info" style={{ marginTop: 16, whiteSpace: 'pre-wrap' }}>
            {t.notes}
          </div>
        )}
      </div>
      <div className="drawer-foot">
        <span className="spacer" />
        <Button variant="primary" icon="pencil" onClick={onEdit}>
          Edit
        </Button>
      </div>
    </Dialog>
  );
}

const GROCERY_CATS = ['groceries', 'quick commerce'];

/** The grocery items on an expense: shown when it has some, offered for grocery categories. */
function GroceryItems({ t }: { t: Txn }) {
  const grocery = GROCERY_CATS.includes((t.category?.name ?? '').toLowerCase());
  const { data } = useApi<GroceryPurchase>(`/groceries/purchases/${t.id}`);
  const [open, setOpen] = useState(false);
  const lines = data?.lines ?? [];
  if (!lines.length && !grocery) return null;
  return (
    <div style={{ marginTop: 18 }}>
      <div className="sb-section" style={{ padding: '0 0 8px', display: 'flex', alignItems: 'center' }}>
        Grocery items
        <Button size="sm" variant="ghost" icon={lines.length ? 'pencil' : 'plus'} className="groc-drawer-btn" onClick={() => setOpen(true)}>
          {lines.length ? 'Edit' : 'Add items'}
        </Button>
      </div>
      {lines.length ? (
        <div className="card card-pad" style={{ padding: '6px 14px' }}>
          {lines.map((l) => (
            <div key={l.id} className="kv">
              <span className="k">{l.name} · {fmtQty(l.qty, l.unit)}</span>
              <span className="v figure">₹{(l.amount / 100).toLocaleString('en-IN')}</span>
            </div>
          ))}
          {data && data.other !== 0 && (
            <div className="kv">
              <span className="k muted">{data.other < 0 ? 'Discount' : 'Other / delivery'}</span>
              <span className="v figure muted">₹{(Math.abs(data.other) / 100).toLocaleString('en-IN')}</span>
            </div>
          )}
        </div>
      ) : (
        <p className="muted" style={{ fontSize: 13, margin: 0 }}>Add what this bought to track item prices and your monthly list.</p>
      )}
      {open && <PurchaseItemsDialog txnId={t.id} onClose={() => setOpen(false)} />}
    </div>
  );
}
