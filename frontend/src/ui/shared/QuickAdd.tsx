'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Account, Category, TxnType } from '../lib/types';
import { api, qs } from '../lib/api';
import { paiseToInput, toPaise, todayIso } from '../lib/format';
import { useApi, useShell } from '../contexts/ShellCtx';
import { Button } from '../primitives/Button';
import { CategoryGlyph } from '../primitives/CategoryGlyph';
import { Dialog, useDialogClose } from '../primitives/Dialog';
import { Icon } from '../primitives/Icon';
import { SegmentedControl } from '../primitives/SegmentedControl';
import { CategoryOptions } from './CategoryOptions';
import { CountsFor, isDate, shiftMonth } from './CountsFor';
import { DrawerHead } from './DrawerHead';
import type { TxnDefaults } from './TxnForm';

const SHOWN = 8;

/** Adding a transaction: amount, category (or the two accounts of a transfer), save. The account you used last is remembered on this device. */
export function QuickAdd({ defaults, onClose, onMore }: { defaults?: TxnDefaults; onClose: () => void; onMore: (d: TxnDefaults) => void }) {
  return (
    <Dialog onClose={onClose} label="Add transaction" width={440}>
      <Body defaults={defaults} onMore={onMore} />
    </Dialog>
  );
}

const GROUPS: [Account['type'], string][] = [
  ['credit_card', 'Credit cards'],
  ['loan', 'Loans'],
  ['investment', 'Investments'],
];

function AccountOptions({ list }: { list: Account[] }) {
  const option = (a: Account) => <option key={a.id} value={a.id}>{a.name}</option>;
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

function Body({ defaults: d = {}, onMore }: { defaults?: TxnDefaults; onMore: (d: TxnDefaults) => void }) {
  const close = useDialogClose();
  const { bump, username } = useShell();
  const [kind, setKind] = useState<TxnType>(d.type ?? 'withdrawal');
  const [amount, setAmount] = useState(d.amount != null ? paiseToInput(d.amount) : '');
  const [note, setNote] = useState(d.description ?? '');
  const [date, setDate] = useState(d.date ?? todayIso());
  const [shift, setShift] = useState(d.shift ?? 0); // the month the reports count it in
  const [picked, setPicked] = useState<string | null>(d.category_id ? String(d.category_id) : null); // the category you chose ('' = none)
  const [gmailId, setGmailId] = useState(d.gmail_message_id ?? ''); // the Inbox message it's recorded from
  const [suggested, setSuggested] = useState<{ text: string; id: string } | null>(null);
  // null = not chosen here: the page's account, else the one used last
  const [account, setAccount] = useState<string | null>(null);
  const [toAccount, setToAccount] = useState<string | null>(null); // transfers
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const amountRef = useRef<HTMLInputElement | null>(null);

  const accounts = useApi<Account[]>('/accounts?type=asset&type=cash&type=credit_card&type=investment&type=loan&include_inactive=false');
  const categories = useApi<Category[]>('/categories');
  const catKind = kind === 'withdrawal' ? 'expense' : 'income';
  const all = (categories.data ?? []).filter((c) => c.kind === catKind);
  const transfer = kind === 'transfer';
  // income goes into a bank or cash; investments and loans only take transfers (as in the full form)
  const own = (accounts.data ?? []).filter((a) => transfer || a.type === 'asset' || a.type === 'cash' || (kind === 'withdrawal' && a.type === 'credit_card'));

  const key = `mm-quick-account:${username ?? ''}:${kind}`;
  const toKey = `${key}:to`;
  const givenId = kind === 'deposit' ? (d.destination_id ?? d.source_id) : (d.source_id ?? (kind === 'withdrawal' ? d.destination_id : undefined));
  const given = givenId ? String(givenId) : '';
  const givenTo = d.destination_id ? String(d.destination_id) : '';
  const usable = (id: string) => own.some((a) => String(a.id) === id);
  // a message about an account MoneyMap doesn't know: ask, never guess your usual one
  const last = (k: string) => (d.gmail_message_id ? '' : remembered(k));
  const only = !d.gmail_message_id && !transfer && own.length === 1 ? String(own[0].id) : '';
  const toId = !transfer ? '' : toAccount ?? [givenTo, last(toKey)].find((id) => usable(id) && id !== account) ?? '';
  const accountId = account !== null && (account === '' || usable(account)) ? account : [given, last(key), only].find((id) => usable(id) && (!transfer || id !== toId)) ?? '';

  // the note suggests a category, as in the full form; one you tapped always stays
  const text = note.trim();
  const payee = (kind === 'withdrawal' ? d.destination_name : kind === 'deposit' ? d.source_name : '')?.trim() ?? '';
  const about = `${text} ${payee}`.trim().slice(0, 500);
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

  // the ones you use most, with the chosen one always among them
  const top = [...all].sort((a, b) => b.transaction_count - a.transaction_count || a.name.localeCompare(b.name)).slice(0, SHOWN);
  const chosen = all.find((c) => String(c.id) === categoryId);
  const tiles = chosen && !top.includes(chosen) ? [...top.slice(0, SHOWN - 1), chosen] : top;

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
      await api('/transactions', {
        method: 'POST',
        body: {
          type: kind,
          date,
          amount: paise,
          description: text || (transfer ? `Transfer to ${own.find((a) => String(a.id) === toId)?.name}`.slice(0, 255) : chosen?.name || (kind === 'withdrawal' ? 'Expense' : 'Income')),
          category_id: !transfer && categoryId ? Number(categoryId) : null,
          auto_match_bill: true,
          counts_for: shift && isDate(date) ? shiftMonth(date, shift) : null,
          gmail_message_id: gmailId || null,
          ...(foreign ? { foreign_currency: d.foreign_currency, foreign_amount: d.foreign_amount } : {}),
          ...(payee ? (kind === 'withdrawal' ? { destination_name: payee } : { source_name: payee }) : {}),
          ...places,
        },
      });
      // an account the page filled in (a card's "Add spend") isn't your usual one
      if (!d.gmail_message_id && accountId !== given) remember(key, accountId);
      if (!d.gmail_message_id && transfer && toId !== givenTo) remember(toKey, toId);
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

  return (
    <form onSubmit={save} style={{ display: 'contents' }}>
      <DrawerHead title="Add transaction" />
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
            setPicked(null);
            setSuggested(null);
          }}
          options={[{ value: 'withdrawal', label: 'Expense' }, { value: 'deposit', label: 'Income' }, { value: 'transfer', label: 'Transfer' }]}
        />
        <label className="quick-amt">
          <span aria-hidden>₹</span>
          <input ref={amountRef} aria-label="Amount in rupees" inputMode="decimal" autoComplete="off" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        {foreign && (
          <div className="hint" style={{ textAlign: 'center', margin: '-8px 0 16px' }}>
            Paid as {d.foreign_currency} {paiseToInput(d.foreign_amount!)}. Enter the rupees charged, from your card statement or bank app.
          </div>
        )}
        {!transfer && <div className="quick-cats" role="group" aria-label="Category">
          {tiles.map((c) => {
            const on = String(c.id) === categoryId;
            return (
              <button key={c.id} type="button" className={on ? 'on' : ''} aria-pressed={on} onClick={() => setPicked(on ? '' : String(c.id))}>
                <CategoryGlyph icon={c.icon} color={c.color} name={c.name} size={34} />
                <span>{c.name}</span>
              </button>
            );
          })}
        </div>}
        {!transfer && all.length > SHOWN && (
          <div className="field">
            <select className="inp" aria-label="All categories" value={categoryId} onChange={(e) => setPicked(e.target.value)}>
              <option value="">No category</option>
              <CategoryOptions categories={categories.data ?? []} kind={catKind} keep={categoryId} />
            </select>
          </div>
        )}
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
      <div className="drawer-foot">
        <Button variant="ghost" onClick={more}>More details</Button>
        <span className="spacer" />
        <Button variant="primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
      </div>
    </form>
  );
}
