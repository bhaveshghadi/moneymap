'use client';
import { useDeferredValue, useState, type FormEvent } from 'react';
import type { Account, Kept, KeptDetail, KeptLinkable } from '../lib/types';
import { api, qs } from '../lib/api';
import { fmtDate, paiseToInput, rs, toPaise, todayIso } from '../lib/format';
import { useApi, useShell } from '../contexts/ShellCtx';
import { useTxn } from '../contexts/TxnCtx';
import { Button } from '../primitives/Button';
import { CategoryGlyph } from '../primitives/CategoryGlyph';
import { Dialog, useDialogClose } from '../primitives/Dialog';
import { ErrorState } from '../primitives/ErrorState';
import { Money } from '../primitives/Money';
import { SegmentedControl } from '../primitives/SegmentedControl';
import { Skeleton } from '../primitives/Skeleton';
import { DrawerHead } from './DrawerHead';
import { TxnRow } from './TxnRow';

const amt = (p: number) => <Money amount={rs(p)} interactive={false} />;
const optional = <span className="muted" style={{ fontWeight: 400 }}>(optional)</span>;

function AccountSelect({ id, label, value, onChange, cards = false }: { id: string; label: string; value: string; onChange: (v: string) => void; cards?: boolean }) {
  const list = useApi<Account[]>('/accounts?type=asset&type=cash&type=credit_card&include_inactive=false').data ?? [];
  const card = list.filter((a) => a.type === 'credit_card');
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} className="inp" value={value} onChange={(e) => onChange(e.target.value)} required>
        <option value="">Choose an account…</option>
        {list.filter((a) => a.type !== 'credit_card').map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        {cards && card.length > 0 && (
          <optgroup label="Credit cards">
            {card.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </optgroup>
        )}
      </select>
    </div>
  );
}

// ---------------------------------------------------------------- add / edit

/** Someone gave you money to keep (`kept` = change its details). */
export function KeptForm({ kept, people = [], onClose, onDeleted }: { kept?: Kept; people?: string[]; onClose: () => void; onDeleted?: () => void }) {
  return (
    <Dialog onClose={onClose} label={kept ? `Edit: ${kept.name}` : 'Keep money for someone'} width={560}>
      <FormBody kept={kept} people={people} onDeleted={onDeleted} />
    </Dialog>
  );
}

function FormBody({ kept, people, onDeleted }: { kept?: Kept; people: string[]; onDeleted?: () => void }) {
  const close = useDialogClose();
  const { bump } = useShell();
  const [person, setPerson] = useState(kept?.person ?? '');
  const [amount, setAmount] = useState(kept?.opening ? paiseToInput(kept.opening) : '');
  const [date, setDate] = useState(todayIso());
  const [how, setHow] = useState<'now' | 'already'>('now');
  const [bank, setBank] = useState('');
  const [returnBy, setReturnBy] = useState(kept?.return_by ?? '');
  const [notes, setNotes] = useState(kept?.notes ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const withAmount = !kept || kept.opening > 0;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const p = withAmount ? toPaise(amount) : null;
    if (withAmount && (p === null || p < 0 || (!kept && p === 0))) return setError('Enter the amount, e.g. 5000');
    setSaving(true);
    const same = { person: person.trim(), return_by: returnBy || null, notes: notes.trim() || null };
    try {
      if (kept) await api(`/people/kept/${kept.id}`, { method: 'PATCH', body: { ...same, ...(withAmount ? { opening: p } : {}) } });
      else await api('/people/kept', { method: 'POST', body: { ...same, amount: p, date, bank_id: how === 'now' ? Number(bank) : null } });
      bump();
      close();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!kept) return;
    if (!confirmDelete) return setConfirmDelete(true);
    setSaving(true);
    try {
      await api(`/people/kept/${kept.id}`, { method: 'DELETE' });
      bump();
      onDeleted?.();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} style={{ display: 'contents' }}>
      <DrawerHead title={kept ? 'Edit' : 'Keep money for someone'} sub={kept ? kept.name : 'Not your income, and taken off your net worth'} />
      <div className="drawer-body">
        {error && <div className="form-error" role="alert">{error}</div>}
        <div className="field">
          <label htmlFor="kp-who">{kept ? 'Whose money' : 'Who gave it to you'}</label>
          <input id="kp-who" className="inp" value={person} onChange={(e) => setPerson(e.target.value)} maxLength={100} required list="kp-people" autoComplete="off" />
          <datalist id="kp-people">{people.map((n) => <option key={n} value={n} />)}</datalist>
        </div>
        {!kept && (
          <div className="field">
            <SegmentedControl
              aria-label="The money"
              value={how}
              onChange={(v) => setHow(v as 'now' | 'already')}
              options={[{ value: 'now', label: 'Record it coming in' }, { value: 'already', label: 'Already in my balance' }]}
            />
            <div className="hint">
              {how === 'now' ? 'Adds the money to the account you choose.' : 'Your account balances stay as they are. If it is recorded as income, open it afterwards and use “Choose a recorded payment”.'}
            </div>
          </div>
        )}
        {withAmount && (
          <div className="row2">
            <div className="field">
              <label htmlFor="kp-amt">{kept ? 'Was in my balance already (₹)' : 'Amount (₹)'}</label>
              <input id="kp-amt" className="inp" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} required />
            </div>
            {!kept && (
              <div className="field">
                <label htmlFor="kp-date">Given on</label>
                <input id="kp-date" type="date" className="inp" value={date} onChange={(e) => setDate(e.target.value)} required />
              </div>
            )}
          </div>
        )}
        {!kept && how === 'now' && <AccountSelect id="kp-bank" label="Into account" value={bank} onChange={setBank} />}
        <div className="field">
          <label htmlFor="kp-by">Give back by {optional}</label>
          <input id="kp-by" type="date" className="inp" value={returnBy} onChange={(e) => setReturnBy(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="kp-notes">Notes {optional}</label>
          <textarea id="kp-notes" className="inp" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />
        </div>
        {confirmDelete && <div className="note warn">Its money in and out entries are deleted too, so your account balances change back.</div>}
      </div>
      <div className="drawer-foot">
        {kept && (
          <Button variant={confirmDelete ? 'primary' : 'ghost'} icon="trash-2" onClick={remove} disabled={saving} className={confirmDelete ? 'btn-danger' : ''}>
            {confirmDelete ? 'Confirm delete' : 'Delete'}
          </Button>
        )}
        <span className="spacer" />
        {!confirmDelete && <Button variant="secondary" onClick={close}>Cancel</Button>}
        <Button variant="primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- got more / gave back

export function KeptMove({ kept, direction, onClose }: { kept: Kept; direction: 'in' | 'out'; onClose: () => void }) {
  return (
    <Dialog onClose={onClose} label={direction === 'in' ? 'Got more to keep' : 'Give back'} width={480}>
      <MoveBody kept={kept} direction={direction} />
    </Dialog>
  );
}

function MoveBody({ kept, direction }: { kept: Kept; direction: 'in' | 'out' }) {
  const close = useDialogClose();
  const { bump } = useShell();
  const back = direction === 'out';
  const [amount, setAmount] = useState(back ? paiseToInput(Math.max(0, kept.keeping)) : '');
  const [date, setDate] = useState(todayIso());
  const [bank, setBank] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const paise = toPaise(amount);
  const left = back && paise ? kept.keeping - paise : null;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!paise || paise <= 0) return setError('Enter the amount, e.g. 5000');
    setSaving(true);
    try {
      await api(`/people/kept/${kept.id}/move`, { method: 'POST', body: { direction, amount: paise, date, bank_id: Number(bank), description: note.trim() || null } });
      bump();
      close();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  };
  return (
    <form onSubmit={submit} style={{ display: 'contents' }}>
      <DrawerHead title={back ? `Give back to ${kept.person}` : `More from ${kept.person}`} sub={<>You&apos;re keeping {amt(Math.max(0, kept.keeping))}</>} />
      <div className="drawer-body">
        {error && <div className="form-error" role="alert">{error}</div>}
        <div className="row2">
          <div className="field">
            <label htmlFor="km-amt">Amount (₹)</label>
            <input id="km-amt" className="inp" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="km-date">Date</label>
            <input id="km-date" type="date" className="inp" value={date} onChange={(e) => setDate(e.target.value)} required />
          </div>
        </div>
        <AccountSelect id="km-bank" label={back ? 'Paid from' : 'Into account'} value={bank} onChange={setBank} cards={back} />
        <div className="field">
          <label htmlFor="km-note">Note {optional}</label>
          <input id="km-note" className="inp" maxLength={200} placeholder={back ? 'e.g. Paid their electricity bill' : ''} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <div className="hint">
          {left !== null && left >= 0 && <>{left === 0 ? 'Nothing left to give back after this. ' : <>{amt(left)} left with you after this. </>}</>}
          {back ? 'Not your spending. If you paid for something for them, record it here too.' : 'Not your income.'}
        </div>
      </div>
      <div className="drawer-foot">
        <span className="spacer" />
        <Button variant="secondary" onClick={close}>Cancel</Button>
        <Button variant="primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- payments already recorded

export function KeptLink({ kept, onClose }: { kept: Kept; onClose: () => void }) {
  return (
    <Dialog onClose={onClose} label="Payments already recorded" width={640}>
      <LinkBody kept={kept} />
    </Dialog>
  );
}

function LinkBody({ kept }: { kept: Kept }) {
  const close = useDialogClose();
  const { bump } = useShell();
  const [q, setQ] = useState('');
  const search = useDeferredValue(q.trim());
  const { data, error: loadError } = useApi<KeptLinkable[]>(`/people/kept/${kept.id}/linkable${qs({ q: search || null })}`);
  const [picked, setPicked] = useState<KeptLinkable[]>([]);
  const [lower, setLower] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const has = (id: number) => picked.some((p) => p.transaction_id === id);
  // ticked ones stay on screen while you search for others
  const rows = [...picked, ...(data ?? []).filter((r) => !has(r.transaction_id))];
  const cameIn = picked.some((p) => p.direction === 'in');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api(`/people/kept/${kept.id}/link`, { method: 'POST', body: { ids: picked.map((p) => p.transaction_id), lower_opening: lower && kept.opening > 0 } });
      bump();
      close();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  };
  return (
    <form onSubmit={submit} style={{ display: 'contents' }}>
      <DrawerHead title="Payments already recorded" sub={kept.name} />
      <div className="drawer-body">
        {(error || loadError) && <div className="form-error" role="alert">{error || loadError}</div>}
        <div className="hint" style={{ marginBottom: 12 }}>
          Tick what {kept.person} gave you, and what you gave back. These payments stop counting as your income or spending.
        </div>
        <div className="field">
          <input className="inp" type="search" aria-label="Search payments" placeholder="Search a name or an amount" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} />
        </div>
        {!data && !rows.length ? (
          <Skeleton variant="block" height={120} />
        ) : rows.length === 0 ? (
          <div className="muted" style={{ fontSize: 13.5, padding: '4px 0 12px' }}>No bank or cash payment found{search ? ` for “${search}”` : ''}.</div>
        ) : (
          <div className="card" style={{ marginBottom: 14 }}>
            {rows.map((r) => (
              <label key={r.transaction_id} className="inv-link-row">
                <input type="checkbox" checked={has(r.transaction_id)} onChange={() => setPicked((l) => (has(r.transaction_id) ? l.filter((p) => p.transaction_id !== r.transaction_id) : [...l, r]))} />
                <span className="mid">
                  <span className="nm">{r.description}</span>
                  <span className="muted">{fmtDate(r.date)} · {r.direction === 'in' ? `into ${r.account}` : `from ${r.account}`}{r.category ? ` · ${r.category}` : ''}</span>
                </span>
                <span className="figure" style={{ color: r.direction === 'in' ? 'var(--mint-700)' : undefined }}>{r.direction === 'in' ? '+' : '−'}{amt(r.amount)}</span>
              </label>
            ))}
          </div>
        )}
        {kept.opening > 0 && cameIn && (
          <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13.5 }}>
            <input type="checkbox" checked={lower} onChange={(e) => setLower(e.target.checked)} style={{ marginTop: 3 }} />
            <span>This is part of the {amt(kept.opening)} you entered as already in your balance, so don&apos;t count it twice.</span>
          </label>
        )}
      </div>
      <div className="drawer-foot">
        <span className="muted" style={{ fontSize: 13 }}>{picked.length} ticked</span>
        <span className="spacer" />
        <Button variant="secondary" onClick={close}>Cancel</Button>
        <Button variant="primary" type="submit" disabled={saving || !picked.length}>{saving ? 'Moving…' : 'Move them here'}</Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- one person's money

export type KeptAction = 'in' | 'out' | 'edit' | 'link';

export function KeptDetails({ id, onClose, onAction }: { id: number; onClose: () => void; onAction: (a: KeptAction) => void }) {
  const { data: k, error, reload } = useApi<KeptDetail>(`/people/kept/${id}`);
  return (
    <Dialog onClose={onClose} label={k?.name ?? 'Money you keep'} width={640}>
      {k ? <DetailsBody k={k} onAction={onAction} /> : (
        <>
          <DrawerHead title="Money you keep" />
          <div className="drawer-body">{error ? <ErrorState message={error} onRetry={reload} /> : <Skeleton variant="block" height={200} />}</div>
        </>
      )}
    </Dialog>
  );
}

function DetailsBody({ k, onAction }: { k: KeptDetail; onAction: (a: KeptAction) => void }) {
  const { openTxn } = useTxn();
  const facts: [string, React.ReactNode][] = [
    ['Got', amt(k.received)],
    ['Given back', amt(k.given_back)],
    ...(k.since ? [['Since', fmtDate(k.since)] as [string, React.ReactNode]] : []),
    ...(k.return_by ? [['Give back by', <span key="by" style={{ color: k.overdue ? 'var(--red-600)' : undefined }}>{fmtDate(k.return_by)}</span>] as [string, React.ReactNode]] : []),
  ];
  return (
    <>
      <DrawerHead title={k.name} sub="Not yours: taken off your net worth" lead={<CategoryGlyph icon="handshake" color="indigo" size={42} />} />
      <div className="drawer-body">
        <div className="muted" style={{ fontSize: 13 }}>{k.keeping < 0 ? 'You gave back more than you got' : 'With you now'}</div>
        <div className="fig" style={{ fontSize: 28, marginBottom: 12 }}>{amt(Math.abs(k.keeping))}</div>
        <div className="people-facts">{facts.map(([label, v]) => <span key={label}><span className="muted">{label} </span><b>{v}</b></span>)}</div>
        {k.notes && <p style={{ whiteSpace: 'pre-wrap', fontSize: 13.5, margin: '0 0 14px' }}>{k.notes}</p>}
        <div className="people-actions">
          <Button variant="primary" icon="arrow-up-from-line" onClick={() => onAction('out')} disabled={k.keeping <= 0}>Give back</Button>
          <Button variant="secondary" icon="arrow-down-to-line" onClick={() => onAction('in')}>Got more</Button>
          <Button variant="secondary" icon="link" onClick={() => onAction('link')}>Choose a recorded payment</Button>
        </div>
        <div className="inv-group-head" style={{ padding: '14px 0 6px' }}><span>Money in and out</span></div>
        {k.opening > 0 && <div className="muted" style={{ fontSize: 13, marginBottom: 6 }}>{amt(k.opening)} was in your balance already.</div>}
        {k.moves.map((t) => <TxnRow key={t.id} t={t} onClick={() => openTxn(t)} />)}
        {k.moves.length === 0 && <div className="muted" style={{ fontSize: 13.5 }}>Nothing recorded from your accounts yet.</div>}
      </div>
      <div className="drawer-foot">
        <Button variant="ghost" icon="settings" onClick={() => onAction('edit')}>Edit</Button>
        <span className="spacer" />
      </div>
    </>
  );
}
