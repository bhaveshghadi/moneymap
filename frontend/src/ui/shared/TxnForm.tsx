'use client';
import { useEffect, useState, type FormEvent } from 'react';
import type { Account, Bill, BudgetMonth, Category, Tag, Txn, TxnType } from '../lib/types';
import { api, qs } from '../lib/api';
import { CURRENCIES, paiseToInput, toPaise, todayIso } from '../lib/format';
import { useApi, useShell } from '../contexts/ShellCtx';
import { Dialog, useDialogClose } from '../primitives/Dialog';
import { Button } from '../primitives/Button';
import { SegmentedControl } from '../primitives/SegmentedControl';
import { Icon } from '../primitives/Icon';
import { DrawerHead } from './DrawerHead';
import { CategoryOptions, kindFor } from './CategoryOptions';

export interface TxnDefaults {
  type?: TxnType;
  date?: string;
  amount?: number; // paise
  foreign_currency?: string;
  foreign_amount?: number; // hundredths
  description?: string;
  source_id?: number;
  destination_id?: number;
  source_name?: string;
  destination_name?: string;
  category_id?: number;
  budget_id?: number;
  bill_id?: number;
  notes?: string;
  /** Inbox: the email this transaction is recorded from. */
  gmail_message_id?: string;
  gmail_subject?: string;
}

const TYPE_OPTIONS = [
  { value: 'withdrawal', label: 'Expense' },
  { value: 'deposit', label: 'Income' },
  { value: 'transfer', label: 'Transfer' },
];

function initial(txn?: Txn, d: TxnDefaults = {}) {
  if (txn) {
    return {
      type: txn.type,
      date: txn.date,
      amount: paiseToInput(txn.amount),
      description: txn.description,
      sourceId: txn.type !== 'deposit' ? String(txn.source.id) : '',
      destId: txn.type !== 'withdrawal' ? String(txn.destination.id) : '',
      // the payee, shown unless it's only a stand-in (the category's name); empty keeps what it has
      sourceName: txn.type === 'deposit' ? txn.source.name : '',
      destName: txn.type === 'withdrawal' ? txn.destination.name : '',
      categoryId: txn.category ? String(txn.category.id) : '',
      budgetId: txn.budget ? String(txn.budget.id) : '',
      billId: txn.bill ? String(txn.bill.id) : 'none',
      tags: txn.tags.join(', '),
      notes: txn.notes ?? '',
      gmailId: txn.gmail?.id ?? '',
      gmailSubject: txn.gmail?.subject ?? '',
      shift: txn.counts_for ? monthsBetween(txn.date, txn.counts_for) : 0,
      fxCur: txn.foreign_currency ?? '',
      fxAmt: txn.foreign_amount ? paiseToInput(txn.foreign_amount) : '',
      autoCat: '', // the category filled in from a suggestion (not by you)
      catTouched: false,
    };
  }
  return {
    type: d.type ?? ('withdrawal' as TxnType),
    date: d.date ?? todayIso(),
    amount: d.amount != null ? paiseToInput(d.amount) : '',
    description: d.description ?? '',
    sourceId: d.source_id ? String(d.source_id) : '',
    destId: d.destination_id ? String(d.destination_id) : '',
    sourceName: d.source_name ?? '',
    destName: d.destination_name ?? '',
    categoryId: d.category_id ? String(d.category_id) : '',
    budgetId: d.budget_id ? String(d.budget_id) : '',
    // 'auto' = let the server match a bill; 'none' = not a bill; otherwise a bill id
    billId: d.bill_id ? String(d.bill_id) : 'auto',
    tags: '',
    notes: d.notes ?? '',
    gmailId: d.gmail_message_id ?? '',
    gmailSubject: d.gmail_subject ?? '',
    shift: 0, // months from the date's month to the one the reports count it in
    fxCur: d.foreign_currency ?? '',
    fxAmt: d.foreign_amount ? paiseToInput(d.foreign_amount) : '',
    autoCat: '',
    catTouched: false,
  };
}

/** 'YYYY-MM-01' of the month `n` months after the date's month. */
function shiftMonth(iso: string, n: number): string {
  const [y, m] = iso.split('-').map(Number);
  const i = y * 12 + (m - 1) + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}-01`;
}

function monthsBetween(from: string, to: string): number {
  const [y1, m1] = from.split('-').map(Number);
  const [y2, m2] = to.split('-').map(Number);
  return (y2 - y1) * 12 + (m2 - m1);
}

function monthName(iso: string): string {
  const [y, m] = iso.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
}

export function TxnForm({ txn, defaults, onClose }: { txn?: Txn; defaults?: TxnDefaults; onClose: () => void }) {
  return (
    <Dialog onClose={onClose} label={txn ? 'Edit transaction' : 'Add transaction'} width={520}>
      <TxnFormBody txn={txn} defaults={defaults} />
    </Dialog>
  );
}

function TxnFormBody({ txn, defaults }: { txn?: Txn; defaults?: TxnDefaults }) {
  const close = useDialogClose();
  const { bump } = useShell();
  const [f, setF] = useState(() => initial(txn, defaults));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // after a category change: the others from the same payee that have a different category
  const [similar, setSimilar] = useState<Similar | null>(null);

  const accounts = useApi<Account[]>('/accounts?type=asset&type=cash&type=credit_card&type=investment&type=loan&include_inactive=false');
  const categories = useApi<Category[]>('/categories');
  const selectedCat = (categories.data ?? []).find((c) => String(c.id) === f.categoryId);
  const tags = useApi<Tag[]>('/tags');
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(f.date);
  const reportMonth = validDate ? shiftMonth(f.date, f.shift) : '';
  const budgets = useApi<BudgetMonth>(`/budgets?month=${(reportMonth || todayIso()).slice(0, 7)}`);
  const bills = useApi<Bill[]>('/bills');
  // No "Paid to" field (the user's choice): a payee from the Inbox / statement or an older entry is kept as it is.
  // names that are only stand-ins (a category's name, "Spending", "Income") aren't real payees
  const standIn = new Set([...(categories.data ?? []).map((c) => c.name.toLowerCase()), 'spending', 'income']);
  const payeeName = f.type === 'withdrawal' ? f.destName : f.sourceName;
  const payeeShown = categories.data && standIn.has(payeeName.trim().toLowerCase()) ? '' : payeeName;

  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }));

  // Category suggestions for what you typed: your rules, your past transactions, common merchants.
  const [sugs, setSugs] = useState<CatSuggestion[]>([]);
  const sugText = `${f.description} ${payeeShown}`.trim().slice(0, 500);
  const sugAccount = f.type === 'withdrawal' ? f.sourceId : f.type === 'deposit' ? f.destId : '';
  const canSuggest = f.type !== 'transfer' && sugText.length >= 3;
  useEffect(() => {
    if (!canSuggest) return;
    let stale = false;
    const timer = setTimeout(() => {
      api<CatSuggestion[]>(`/categories/suggest${qs({ text: sugText, type: f.type, account_id: sugAccount || null })}`)
        .then((list) => {
          if (stale) return;
          setSugs(list);
          if (txn) return; // editing: only offered, never filled in
          const next = list[0] ? String(list[0].category_id) : '';
          // fill an empty category, or replace one filled in from an earlier suggestion; never one you picked
          setF((p) => (!p.catTouched && (p.categoryId === '' || p.categoryId === p.autoCat) ? { ...p, categoryId: next, autoCat: next } : p));
        })
        .catch(() => {
          if (!stale) setSugs([]);
        });
    }, 350);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [canSuggest, sugText, f.type, sugAccount, txn]);
  const shownSugs = canSuggest ? sugs : [];
  const pickCategory = (v: string) => setF((p) => ({ ...p, categoryId: v, catTouched: true }));
  const [showFx, setShowFx] = useState(false);
  const fxRate = (() => {
    const inr = toPaise(f.amount);
    const fx = f.fxCur ? toPaise(f.fxAmt) : null;
    return inr && fx && inr > 0 && fx > 0 ? (inr / fx).toFixed(2) : null;
  })();
  // Inactive accounts are hidden, except the one this transaction already uses.
  const own = accounts.data ?? [];
  const keepOwn = txn ? [txn.source, txn.destination].filter((a) => ['asset', 'cash', 'credit_card', 'emi_plan', 'loan', 'investment'].includes(a.type) && !own.some((o) => o.id === a.id)) : [];
  const ownOptions = [...own, ...keepOwn];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const amount = toPaise(f.amount);
    if (amount === null || amount <= 0) return setError('Enter an amount greater than zero, e.g. 1250 or 1250.50');
    const fx = f.fxCur && f.fxAmt.trim() ? toPaise(f.fxAmt) : null;
    if (f.fxCur && f.fxAmt.trim() && (fx === null || fx <= 0)) return setError(`Enter the ${f.fxCur} amount, e.g. 5 or 12.99`);
    const body: Record<string, unknown> = {
      type: f.type,
      date: f.date,
      amount,
      description: f.description,
      category_id: f.type !== 'transfer' && f.categoryId ? Number(f.categoryId) : null,
      budget_id: f.type === 'withdrawal' && f.budgetId ? Number(f.budgetId) : null,
      bill_id: f.type === 'withdrawal' && !['auto', 'none'].includes(f.billId) ? Number(f.billId) : null,
      auto_match_bill: f.billId === 'auto',
      tags: f.tags.split(',').map((s) => s.trim()).filter(Boolean),
      notes: f.notes || null,
      gmail_message_id: f.gmailId || null,
      counts_for: f.shift && reportMonth ? reportMonth : null,
      foreign_currency: fx ? f.fxCur : null,
      foreign_amount: fx ? fx : null,
    };
    if (f.type === 'withdrawal') {
      body.source_id = f.sourceId ? Number(f.sourceId) : null;
      if (payeeShown.trim()) body.destination_name = payeeShown.trim(); // empty: the server keeps or makes a stand-in
    } else if (f.type === 'deposit') {
      if (payeeShown.trim()) body.source_name = payeeShown.trim();
      body.destination_id = f.destId ? Number(f.destId) : null;
    } else {
      body.source_id = f.sourceId ? Number(f.sourceId) : null;
      body.destination_id = f.destId ? Number(f.destId) : null;
    }
    setSaving(true);
    try {
      if (txn) await api(`/transactions/${txn.id}`, { method: 'PUT', body });
      else await api('/transactions', { method: 'POST', body });
      bump();
      const newCat = f.type !== 'transfer' && f.categoryId ? f.categoryId : '';
      if (txn && newCat && newCat !== (txn.category ? String(txn.category.id) : '')) {
        const sim = await api<{ payee: string | null; ids: number[] }>(`/transactions/${txn.id}/similar`).catch(() => null);
        if (sim?.payee && sim.ids.length) {
          setSimilar({ payee: sim.payee, ids: sim.ids, categoryId: Number(newCat), category: selectedCat?.name ?? 'this category' });
          return;
        }
      }
      close();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!txn) return;
    if (!confirmDelete) return setConfirmDelete(true);
    setSaving(true);
    try {
      await api(`/transactions/${txn.id}`, { method: 'DELETE' });
      bump();
      close();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  };

  // Investments only take transfers (money in from a bank, money back out to it). Loans: transfers
  // (the loan money into your bank) and "Paid from" (charges the lender kept out of the loan).
  const ownSelect = (value: string, onChange: (v: string) => void, label: string, id: string, transfer = false, loans = transfer) => (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} className="inp" value={value} onChange={(e) => onChange(e.target.value)} required>
        <option value="">Choose an account…</option>
        {ownOptions.filter((a) => a.type !== 'credit_card' && a.type !== 'investment' && a.type !== 'loan').map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
        {ownOptions.some((a) => a.type === 'credit_card') && (
          <optgroup label="Credit cards">
            {ownOptions.filter((a) => a.type === 'credit_card').map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}{'account_number' in a && a.account_number ? ` ··${a.account_number}` : ''}
              </option>
            ))}
          </optgroup>
        )}
        {loans && ownOptions.some((a) => a.type === 'loan') && (
          <optgroup label="Loans">
            {ownOptions.filter((a) => a.type === 'loan').map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </optgroup>
        )}
        {transfer && ownOptions.some((a) => a.type === 'investment') && (
          <optgroup label="Investments">
            {ownOptions.filter((a) => a.type === 'investment').map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </optgroup>
        )}
      </select>
      {accounts.data && own.length === 0 && <div className="hint">No accounts yet — add one on the Accounts page first.</div>}
    </div>
  );

  if (similar) {
    return <ApplyToOthers similar={similar} onDone={close} />;
  }

  return (
    <form onSubmit={submit} style={{ display: 'contents' }}>
      <DrawerHead title={txn ? 'Edit transaction' : 'Add transaction'} sub="Amounts are in ₹" />
      <div className="drawer-body">
        {error && <div className="form-error" role="alert">{error}</div>}
        {f.gmailId && (
          <div className="note info" style={{ marginBottom: 14 }}>
            <Icon name="mail" size={15} />
            <span style={{ flex: 1, minWidth: 0 }}>
              {f.gmailId.startsWith('sms-') ? 'From ' : 'From email: '}<b>{f.gmailSubject || '(no subject)'}</b>
            </span>
            <button type="button" className="prov" onClick={() => setF((p) => ({ ...p, gmailId: '', gmailSubject: '' }))} title="Unlink the email">
              <Icon name="unlink" size={13} /> Unlink
            </button>
          </div>
        )}
        <div className="field">
          <SegmentedControl aria-label="Transaction type" value={f.type} onChange={(v) => set('type', v as TxnType)} options={TYPE_OPTIONS} />
        </div>
        <div className="field">
          <label htmlFor="tx-desc">Description</label>
          <input id="tx-desc" className="inp" value={f.description} onChange={(e) => set('description', e.target.value)} required maxLength={255} placeholder="e.g. Groceries at DMart" />
        </div>
        <div className="row2">
          <div className="field">
            <label htmlFor="tx-amt">Amount (₹)</label>
            <input id="tx-amt" className="inp" inputMode="decimal" value={f.amount} onChange={(e) => set('amount', e.target.value)} required placeholder="0.00" />
            {!f.amount && f.fxCur && f.fxAmt && <div className="hint">Enter the rupees charged for {f.fxCur} {f.fxAmt}: from your card statement or bank app.</div>}
          </div>
          <div className="field">
            <label htmlFor="tx-date">Date</label>
            <input id="tx-date" type="date" className="inp" value={f.date} onChange={(e) => set('date', e.target.value)} required />
          </div>
        </div>
        {f.type !== 'transfer' && (showFx || f.fxCur ? (
          <div className="field">
            <label htmlFor="tx-fx-amt">
              Paid in another currency <span className="muted" style={{ fontWeight: 400 }}>(optional)</span>
            </label>
            <div style={{ display: 'grid', gridTemplateColumns: '96px minmax(0, 1fr) auto', gap: 8 }}>
              <select className="inp" aria-label="Currency" value={f.fxCur} onChange={(e) => set('fxCur', e.target.value)}>
                <option value="">—</option>
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <input id="tx-fx-amt" className="inp" inputMode="decimal" value={f.fxAmt} onChange={(e) => set('fxAmt', e.target.value)} placeholder="e.g. 5.00" disabled={!f.fxCur} />
              <Button variant="ghost" size="sm" icon="x" aria-label="Not paid in another currency" onClick={() => { setF((p) => ({ ...p, fxCur: '', fxAmt: '' })); setShowFx(false); }} />
            </div>
            {fxRate && <div className="hint">1 {f.fxCur} = ₹{fxRate} with the amount above (card markup and GST are charged separately).</div>}
          </div>
        ) : (
          <div style={{ marginTop: -6, marginBottom: 10 }}>
            <button type="button" className="link-btn" style={{ fontSize: 12.5 }} onClick={() => setShowFx(true)}>Paid in another currency?</button>
          </div>
        ))}
        {validDate && (
          <div className="field">
            <label htmlFor="tx-month">
              Counts for <span className="muted" style={{ fontWeight: 400 }}>(month in reports)</span>
            </label>
            <select id="tx-month" className="inp" value={f.shift} onChange={(e) => set('shift', Number(e.target.value))}>
              {[...new Set([-1, 0, 1, f.shift])].sort((a, b) => a - b).map((n) => (
                <option key={n} value={n}>
                  {n === 0 ? 'Same month' : n === 1 ? 'Next month' : n === -1 ? 'Previous month' : 'Another month'} ({monthName(shiftMonth(f.date, n))})
                </option>
              ))}
            </select>
            {f.shift !== 0 && (
              <div className="hint">
                Overview, Budgets and Analysis count it in {monthName(reportMonth)}. Balances still use the date.
              </div>
            )}
          </div>
        )}

        {f.type === 'withdrawal' && ownSelect(f.sourceId, (v) => set('sourceId', v), 'Paid from', 'tx-src', false, true)}
        {f.type === 'deposit' && ownSelect(f.destId, (v) => set('destId', v), 'Into account', 'tx-dst')}
        {f.type === 'transfer' && (
          <div className="row2">
            {ownSelect(f.sourceId, (v) => set('sourceId', v), 'From account', 'tx-src', true)}
            {ownSelect(f.destId, (v) => set('destId', v), 'To account', 'tx-dst', true)}
          </div>
        )}

        {f.type !== 'transfer' && (
          <div className="field">
            <label htmlFor="tx-cat" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              Category
              {selectedCat?.kind === 'expense' && (
                <span className={`badge ${selectedCat.essential ? 'mint' : 'neutral'}`} title="Essential spending counts towards the emergency fund">
                  {selectedCat.essential ? 'Essential' : 'Not essential'}
                </span>
              )}
            </label>
            <select id="tx-cat" className="inp" value={f.categoryId} onChange={(e) => pickCategory(e.target.value)}>
              <option value="">Uncategorised</option>
              <CategoryOptions categories={categories.data ?? []} kind={kindFor(f.type)} keep={f.categoryId} markEssential />
            </select>
            {shownSugs.length > 0 && (
              <div className="cat-sugs" aria-label="Suggested categories">
                <span className="cat-sugs-label">Suggested</span>
                {shownSugs.map((s) => {
                  const on = f.categoryId === String(s.category_id);
                  return (
                    <button key={s.category_id} type="button" className={`chip ${on ? 'on' : ''}`} aria-pressed={on} title={s.reason} onClick={() => pickCategory(String(s.category_id))}>
                      {s.name}
                      <span className="why">{s.reason}</span>
                    </button>
                  );
                })}
              </div>
            )}
            {f.autoCat !== '' && f.categoryId === f.autoCat && !f.catTouched && <div className="hint">Filled in from the first suggestion — change it if it&apos;s wrong.</div>}
            {selectedCat?.kind === 'expense' && f.type === 'withdrawal' && (
              <div className="hint">
                {selectedCat.essential
                  ? 'Counts towards your emergency fund target.'
                  : 'Not counted in your emergency fund target.'}{' '}
                Change it on Categories.
              </div>
            )}
          </div>
        )}
        {f.type === 'withdrawal' && (
          <div className="row2">
          <div className="field">
            <label htmlFor="tx-budget">Budget</label>
            <select id="tx-budget" className="inp" value={f.budgetId} onChange={(e) => set('budgetId', e.target.value)}>
              <option value="">No budget</option>
              {(budgets.data?.budgets ?? [])
                .filter((b) => b.active || String(b.id) === f.budgetId)
                .map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="tx-bill">Bill</label>
            <select id="tx-bill" className="inp" value={f.billId} onChange={(e) => set('billId', e.target.value)}>
              {!txn && <option value="auto">Match automatically</option>}
              <option value="none">Not a bill</option>
              {(bills.data ?? [])
                .filter((b) => b.active || String(b.id) === f.billId)
                .map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
            </select>
          </div>
          </div>
        )}
        <div className="field">
          <label htmlFor="tx-tags">Tags</label>
          <input id="tx-tags" className="inp" list="tx-tags-list" value={f.tags} onChange={(e) => set('tags', e.target.value)} placeholder="Comma-separated, e.g. trip, goa" />
          <datalist id="tx-tags-list">
            {(tags.data ?? []).map((t) => (
              <option key={t.id} value={f.tags.includes(',') ? f.tags.replace(/[^,]*$/, ' ' + t.name) : t.name} />
            ))}
          </datalist>
        </div>
        <div className="field">
          <label htmlFor="tx-notes">Notes</label>
          <textarea id="tx-notes" className="inp" value={f.notes} onChange={(e) => set('notes', e.target.value)} />
        </div>
      </div>
      <div className="drawer-foot">
        {txn && (
          <Button variant={confirmDelete ? 'primary' : 'ghost'} icon="trash-2" onClick={remove} disabled={saving} className={confirmDelete ? 'btn-danger' : ''}>
            {confirmDelete ? 'Confirm delete' : 'Delete'}
          </Button>
        )}
        <span className="spacer" />
        <Button variant="secondary" onClick={close}>
          Cancel
        </Button>
        <Button variant="primary" type="submit" disabled={saving}>
          {saving ? 'Saving…' : txn ? 'Save changes' : 'Add transaction'}
        </Button>
      </div>
    </form>
  );
}

type CatSuggestion = { category_id: number; name: string; reason: string; source: 'rule' | 'history' | 'common' };

/** Saved: offer the same category for the others from this payee (no rule is made). */
type Similar = { payee: string; ids: number[]; categoryId: number; category: string };

function ApplyToOthers({ similar, onDone }: { similar: Similar; onDone: () => void }) {
  const { bump } = useShell();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = similar.ids.length;
  const apply = async () => {
    setBusy(true);
    setError(null);
    try {
      await api('/transactions/bulk', { method: 'POST', body: { ids: similar.ids, category_id: similar.categoryId } });
      bump();
      onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <>
      <DrawerHead title="Saved" sub="Same payee, other transactions" />
      <div className="drawer-body">
        {error && <div className="form-error" role="alert">{error}</div>}
        <p style={{ marginTop: 0, fontSize: 14, lineHeight: 1.55 }}>
          {n} other transaction{n === 1 ? '' : 's'} from <b>{similar.payee}</b> {n === 1 ? 'has' : 'have'} a different category. Set {n === 1 ? 'it' : 'them'} to{' '}
          <b>{similar.category}</b> too?
        </p>
        <div className="hint">Only these {n} change — no rule is created, so future ones aren&apos;t affected.</div>
      </div>
      <div className="drawer-foot">
        <span className="spacer" />
        <Button variant="secondary" onClick={onDone} disabled={busy}>No, just this one</Button>
        <Button variant="primary" onClick={apply} disabled={busy}>{busy ? 'Applying…' : `Apply to ${n}`}</Button>
      </div>
    </>
  );
}
