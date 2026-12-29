'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Account, AccountRef, Category, Txn, TxnType } from '../lib/types';
import { api, qs } from '../lib/api';
import { paiseToInput, toPaise, todayIso } from '../lib/format';
import { useApi, useShell } from '../contexts/ShellCtx';
import { Button } from '../primitives/Button';
import { CategoryGlyph } from '../primitives/CategoryGlyph';
import { Dialog, useDialogClose } from '../primitives/Dialog';
import { Icon } from '../primitives/Icon';
import { SegmentedControl } from '../primitives/SegmentedControl';
import { GroupedCategoryOptions, categoryGroups } from './CategoryOptions';
import { CountsFor, isDate, shiftMonth } from './CountsFor';
import { DrawerHead } from './DrawerHead';
import { ApplyToOthers, monthsBetween, type Similar, type TxnDefaults } from './TxnForm';

const SHOWN = 8;

/** Adding or editing (`txn`) a transaction: amount, category (or the two accounts of a transfer), save.
 * The account you used last is remembered on this device. */
export function QuickAdd({ txn, defaults, onClose, onMore }: { txn?: Txn; defaults?: TxnDefaults; onClose: () => void; onMore: (d: TxnDefaults) => void }) {
  return (
    <Dialog onClose={onClose} label={txn ? 'Edit transaction' : 'Add transaction'} width={720}>
      <Body txn={txn} defaults={txn ? defaultsOf(txn) : defaults} onMore={onMore} />
    </Dialog>
  );
}

/** A saved transaction as the form's starting values. */
function defaultsOf(t: Txn): TxnDefaults {
  return {
    type: t.type,
    date: t.date,
    amount: t.amount,
    description: t.description,
    source_id: t.type !== 'deposit' ? t.source.id : undefined,
    destination_id: t.type !== 'withdrawal' ? t.destination.id : undefined,
    category_id: t.category?.id,
    shift: t.counts_for ? monthsBetween(t.date, t.counts_for) : 0,
    foreign_currency: t.foreign_currency ?? undefined,
    foreign_amount: t.foreign_amount ?? undefined,
    gmail_message_id: t.gmail?.id,
    gmail_subject: t.gmail?.subject ?? undefined,
  };
}

const GROUPS: [Account['type'], string][] = [
  ['credit_card', 'Credit cards'],
  ['loan', 'Loans'],
  ['investment', 'Investments'],
  ['held', 'Kept for others'],
];

function AccountOptions({ list }: { list: AccountRef[] }) {
  const option = (a: AccountRef) => <option key={a.id} value={a.id}>{a.name}</option>;
  return (
    <>
      <option value="">Choose an account…</option>
      {list.filter((a) => !GROUPS.some(([t]) => t === a.type)).map(option)}
      {GROUPS.map(([type, label]) => {
        const some = list.filter((a) => a.type === type);
        return some.length > 0 && <optgroup key={type} label={label}>{some.map(option)}</optgroup>;
      })}
    </>
  );
}

function remember(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private window: just not remembered */
  }
}

function remembered(key: string): string {
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

function Body({ txn, defaults: d = {}, onMore }: { txn?: Txn; defaults?: TxnDefaults; onMore: (d: TxnDefaults) => void }) {
  const close = useDialogClose();
  const { bump, username } = useShell();
  const [kind, setKind] = useState<TxnType>(d.type ?? 'withdrawal');
  const [amount, setAmount] = useState(d.amount != null ? paiseToInput(d.amount) : '');
  const [note, setNote] = useState(d.description ?? '');
  const [date, setDate] = useState(d.date ?? todayIso());
  const [shift, setShift] = useState(d.shift ?? 0); // the month the reports count it in
  const [picked, setPicked] = useState<string | null>(d.category_id ? String(d.category_id) : txn ? '' : null); // the category you chose ('' = none)
  const [gmailId, setGmailId] = useState(d.gmail_message_id ?? ''); // the Inbox message it's recorded from
  const [suggested, setSuggested] = useState<{ text: string; id: string } | null>(null);
  // null = not chosen here: the page's account, else the one used last
  const [account, setAccount] = useState<string | null>(null);
  const [toAccount, setToAccount] = useState<string | null>(null); // transfers
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [similar, setSimilar] = useState<Similar | null>(null); // edited: others from this payee with another category
  const amountRef = useRef<HTMLInputElement | null>(null);

  const accounts = useApi<Account[]>('/accounts?type=asset&type=cash&type=credit_card&type=investment&type=loan&type=held&include_inactive=false');
  const categories = useApi<Category[]>('/categories');
  const catKind = kind === 'withdrawal' ? 'expense' : 'income';
  const all = (categories.data ?? []).filter((c) => c.kind === catKind);
  const transfer = kind === 'transfer';
  // income goes into a bank or cash; investments and loans only take transfers (as in the full form)
  const fits = (a: AccountRef) => transfer || a.type === 'asset' || a.type === 'cash' || (kind === 'withdrawal' && a.type === 'credit_card');
  // the accounts this transaction already uses stay in the list, also closed ones
  const mine = txn && kind === txn.type ? [txn.source, txn.destination].filter((a) => a.type !== 'expense' && a.type !== 'revenue') : [];
  const open: AccountRef[] = accounts.data ?? [];
  const own = [...open.filter((a) => fits(a) || mine.some((m) => m.id === a.id)), ...mine.filter((m) => !open.some((a) => a.id === m.id))];

  const key = `mm-quick-account:${username ?? ''}:${kind}`;
  const toKey = `${key}:to`;
  const givenId = kind === 'deposit' ? (d.destination_id ?? d.source_id) : (d.source_id ?? (kind === 'withdrawal' ? d.destination_id : undefined));
  const given = givenId ? String(givenId) : '';
  const givenTo = d.destination_id ? String(d.destination_id) : '';
  const usable = (id: string) => own.some((a) => String(a.id) === id);
  // a message about an account MoneyMap doesn't know: ask, never guess your usual one
  const last = (k: string) => (txn || d.gmail_message_id ? '' : remembered(k));
  const only = !txn && !d.gmail_message_id && !transfer && own.length === 1 ? String(own[0].id) : '';
  const toId = !transfer ? '' : toAccount ?? [givenTo, last(toKey)].find((id) => usable(id) && id !== account) ?? '';
  const accountId = account !== null && (account === '' || usable(account)) ? account : [given, last(key), only].find((id) => usable(id) && (!transfer || id !== toId)) ?? '';

  // the note suggests a category, as in the full form; one you tapped always stays
  const text = note.trim();
  const payee = (kind === 'withdrawal' ? d.destination_name : kind === 'deposit' ? d.source_name : '')?.trim() ?? '';
  // editing: who it was paid to, unless that's only a stand-in (a category's name)
  const had = txn && kind === txn.type && !transfer ? (kind === 'withdrawal' ? txn.destination.name : txn.source.name) : '';
  const standIn = ['spending', 'income'].includes(had.toLowerCase()) || (categories.data ?? []).some((c) => c.name.toLowerCase() === had.toLowerCase());
  const about = `${text} ${payee || (standIn ? '' : had)}`.trim().slice(0, 500);
  const categoryId = picked ?? (suggested && suggested.text === about ? suggested.id : '');
  useEffect(() => {
    if (transfer || about.length < 3) return;
    let stale = false;
    const t = setTimeout(() => {
      api<{ category_id: number }[]>(`/categories/suggest${qs({ text: about, type: kind, account_id: accountId || null })}`)
        .then((l) => !stale && setSuggested({ text: about, id: l[0] ? String(l[0].category_id) : '' }))
        .catch(() => {});
    }, 300);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [about, kind, transfer, accountId]);

  // editing: a suggestion is only offered, never filled in
  const offered = txn && categoryId === '' && suggested?.text === about ? all.find((c) => String(c.id) === suggested.id) : undefined;

  // every essential category, then the others you use most, with the chosen one always among them
  const chosen = all.find((c) => String(c.id) === categoryId);
  const groups = categoryGroups(all);
  const often = groups.essential.length ? groups.used : [...groups.used, ...groups.rest].slice(0, SHOWN); // income has no essentials: fill the tiles
  const tiles: [string, Category[]][] = [
    ['Essential', groups.essential],
    ['Most used', chosen && !chosen.essential && !often.includes(chosen) ? [...often.slice(0, SHOWN - 1), chosen] : often],
  ];

  // after the dialog has put the focus on its close button
  useEffect(() => {
    if (d.amount != null) return; // filled in: don't open the phone's keyboard over the form
    const t = setTimeout(() => amountRef.current?.focus(), 60);
    return () => clearTimeout(t);
  }, [d.amount]);

  const foreign = !transfer && !!d.foreign_currency && !!d.foreign_amount;
  const places = {
    ...(kind !== 'deposit' && accountId ? { source_id: Number(accountId) } : {}),
    ...(kind === 'deposit' && accountId ? { destination_id: Number(accountId) } : {}),
    ...(transfer && toId ? { destination_id: Number(toId) } : {}),
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const paise = toPaise(amount);
    if (paise === null || paise <= 0) return setError('Enter an amount greater than zero, e.g. 250');
    if (!accountId) return setError(kind === 'withdrawal' ? 'Choose what you paid from' : transfer ? 'Choose the account the money leaves' : 'Choose the account it came into');
    if (transfer && !toId) return setError('Choose the account the money goes to');
    if (transfer && toId === accountId) return setError('Choose two different accounts');
    setSaving(true);
    try {
      await api(txn ? `/transactions/${txn.id}` : '/transactions', {
        method: txn ? 'PUT' : 'POST',
        body: {
          type: kind,
          date,
          amount: paise,
          description: text || (transfer ? `Transfer to ${own.find((a) => String(a.id) === toId)?.name}`.slice(0, 255) : chosen?.name || (kind === 'withdrawal' ? 'Expense' : 'Income')),
          category_id: !transfer && categoryId ? Number(categoryId) : null,
          auto_match_bill: !txn,
          counts_for: shift && isDate(date) ? shiftMonth(date, shift) : null,
          gmail_message_id: gmailId || null,
          ...(foreign ? { foreign_currency: d.foreign_currency, foreign_amount: d.foreign_amount } : {}),
          ...(payee ? (kind === 'withdrawal' ? { destination_name: payee } : { source_name: payee }) : {}),
          // an edit replaces everything, so what this form doesn't show goes back as it was (the server keeps the payee)
          ...(txn ? { budget_id: txn.budget?.id ?? null, bill_id: txn.bill?.id ?? null, tags: txn.tags, notes: txn.notes } : {}),
          ...places,
        },
      });
      // an account the page filled in (a card's "Add spend") isn't your usual one
      if (!txn && !d.gmail_message_id && accountId !== given) remember(key, accountId);
      if (!txn && !d.gmail_message_id && transfer && toId !== givenTo) remember(toKey, toId);
      bump();
      if (txn && !transfer && categoryId && categoryId !== String(txn.category?.id ?? '')) {
        const sim = await api<{ payee: string | null; ids: number[] }>(`/transactions/${txn.id}/similar`).catch(() => null);
        if (sim?.payee && sim.ids.length) return setSimilar({ payee: sim.payee, ids: sim.ids, categoryId: Number(categoryId), category: chosen?.name ?? 'this category' });
      }
      close();
    } catch (err) {
      setError((err as Error).message);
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

  const more = () =>
    onMore({
      ...d,
      source_id: undefined,
      destination_id: undefined,
      gmail_message_id: gmailId || undefined,
      type: kind,
      date,
      shift,
      amount: toPaise(amount) ?? undefined,
      description: text || undefined,
      category_id: !transfer && categoryId ? Number(categoryId) : undefined,
      ...places,
    });

  if (similar) return <ApplyToOthers similar={similar} onDone={close} />;

  // kept, but only shown in the full form (budgets and bills are for expenses)
  const hidden = txn
    ? [kind === 'withdrawal' && txn.budget && `budget (${txn.budget.name})`, kind === 'withdrawal' && txn.bill && `bill (${txn.bill.name})`, txn.tags.length > 0 && `tags (${txn.tags.join(', ')})`, txn.notes && 'notes'].filter(Boolean)
    : [];

  return (
    <form onSubmit={save} style={{ display: 'contents' }}>
      <DrawerHead title={txn ? 'Edit transaction' : 'Add transaction'} />
      <div className="drawer-body quick">
        {error && <div className="form-error" role="alert">{error}</div>}
        {gmailId && (
          <div className="note info" style={{ marginBottom: 14 }}>
            <Icon name="mail" size={15} />
            <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
              {gmailId.startsWith('sms-') ? '' : 'From email: '}<b>{d.gmail_subject || '(no subject)'}</b>
            </span>
            <button type="button" className="prov" onClick={() => setGmailId('')} title="Unlink the message">
              <Icon name="unlink" size={13} /> Unlink
            </button>
          </div>
        )}
        <SegmentedControl
          aria-label="Type"
          value={kind}
          onChange={(v) => {
            setKind(v as TxnType);
            setPicked(!txn ? null : v === txn.type && txn.category ? String(txn.category.id) : '');
            setSuggested(null);
          }}
          options={[{ value: 'withdrawal', label: 'Expense' }, { value: 'deposit', label: 'Income' }, { value: 'transfer', label: 'Transfer' }]}
        />
        <label className="quick-amt">
          <span aria-hidden>₹</span>
          <input ref={amountRef} className={amount.length > 8 ? 'long' : undefined} aria-label="Amount in rupees" inputMode="decimal" autoComplete="off" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        {foreign && (
          <div className="hint" style={{ textAlign: 'center', margin: '-8px 0 16px' }}>
            Paid as {d.foreign_currency} {paiseToInput(d.foreign_amount!)}.{!txn && ' Enter the rupees charged, from your card statement or bank app.'}
          </div>
        )}
        <div className="quick-pair">
          <div className="field">
            <label htmlFor="qa-acc">{kind === 'withdrawal' ? 'Paid from' : transfer ? 'From account' : 'Into account'}</label>
            <select id="qa-acc" className="inp" value={accountId} onChange={(e) => setAccount(e.target.value)}>
              <AccountOptions list={own} />
            </select>
            {accounts.data && own.length === 0 && <div className="hint">No accounts yet — add one on the Accounts page first.</div>}
          </div>
          {transfer && (
            <div className="field">
              <label htmlFor="qa-to">To account</label>
              <select id="qa-to" className="inp" value={toId} onChange={(e) => setToAccount(e.target.value)}>
                <AccountOptions list={own} />
              </select>
            </div>
          )}
          {!transfer && (
            <div className="field">
              <label htmlFor="qa-cat">Category</label>
              <select id="qa-cat" className="inp" value={categoryId} onChange={(e) => setPicked(e.target.value)}>
                <option value="">No category</option>
                <GroupedCategoryOptions categories={categories.data ?? []} kind={catKind} keep={categoryId} />
              </select>
            </div>
          )}
        </div>
        {offered && (
          <div className="cat-sugs" style={{ margin: '0 0 14px' }}>
            <span className="cat-sugs-label">Suggested</span>
            <button type="button" className="chip" onClick={() => setPicked(String(offered.id))}>{offered.name}</button>
          </div>
        )}
        {!transfer && tiles.map(([label, list]) => list.length > 0 && (
          <div key={label} role="group" aria-label={`${label} categories`}>
            {groups.essential.length > 0 && <div className="quick-cats-label">{label}</div>}
            <div className="quick-cats">
              {list.map((c) => {
                const on = String(c.id) === categoryId;
                return (
                  <button key={c.id} type="button" className={on ? 'on' : ''} aria-pressed={on} onClick={() => setPicked(on ? '' : String(c.id))}>
                    <CategoryGlyph icon={c.icon} color={c.color} name={c.name} size={28} />
                    <span>{c.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
        <div className="quick-last">
          <div className="quick-two">
            <div className="field">
              <label htmlFor="qa-note">Note <span className="muted" style={{ fontWeight: 400 }}>(optional)</span></label>
              <input id="qa-note" className="inp" maxLength={255} placeholder={transfer ? 'e.g. To savings' : 'e.g. Tea'} value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="qa-date">Date</label>
              <input id="qa-date" type="date" className="inp" required value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
          </div>
          <CountsFor id="qa-month" date={date} shift={shift} onChange={setShift} />
        </div>
        {hidden.length > 0 && <div className="hint">Also kept: {hidden.join(', ')}. Change {hidden.length === 1 ? 'it' : 'them'} in More details.</div>}
      </div>
      <div className="drawer-foot">
        {txn && (
          <Button variant={confirmDelete ? 'primary' : 'ghost'} icon="trash-2" onClick={remove} disabled={saving} className={confirmDelete ? 'btn-danger' : ''}>
            {confirmDelete ? 'Confirm delete' : 'Delete'}
          </Button>
        )}
        {!confirmDelete && <Button variant="ghost" onClick={more}>More details</Button>}
        <span className="spacer" />
        <Button variant="primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
      </div>
    </form>
  );
}
