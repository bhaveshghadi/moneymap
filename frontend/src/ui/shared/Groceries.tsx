'use client';
import { useMemo, useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import { useApi, useShell } from '../contexts/ShellCtx';
import type { Account, GroceryEntryUnit, GroceryGroup, GroceryItem, GroceryMonth, GroceryPurchase, GroceryUnit } from '../lib/types';
import { fmtDate, inr, paiseToInput, toPaise, todayIso } from '../lib/format';
import { Button } from '../primitives/Button';
import { Icon } from '../primitives/Icon';
import { Dialog, useDialogClose } from '../primitives/Dialog';
import { DrawerHead } from './DrawerHead';
import { GroceryPicker, PurchaseNote } from './GroceryPicker';

// ---------------------------------------------------------------- formatting

const UNIT_LABEL: Record<GroceryUnit, string> = { kg: 'kg', l: 'L', pack: 'pack', piece: 'pc' };
export const UNIT_NAME: Record<GroceryUnit, string> = { kg: 'Kilograms', l: 'Litres', pack: 'Packs', piece: 'Pieces' };
/** Entry units that fit an item's unit; a new item can take any. */
const FITS: Record<GroceryUnit, GroceryEntryUnit[]> = { kg: ['kg', 'g'], l: ['l', 'ml'], pack: ['pack'], piece: ['piece', 'dozen'] };
const ALL_ENTRY: GroceryEntryUnit[] = ['kg', 'g', 'l', 'ml', 'pack', 'piece', 'dozen'];
const ENTRY_LABEL: Record<GroceryEntryUnit, string> = { kg: 'kg', g: 'g', l: 'L', ml: 'ml', pack: 'pack', piece: 'pc', dozen: 'dozen' };
const PER: Record<GroceryEntryUnit, [GroceryUnit, number]> = {
  kg: ['kg', 1], g: ['kg', 0.001], l: ['l', 1], ml: ['l', 0.001], pack: ['pack', 1], piece: ['piece', 1], dozen: ['piece', 12],
};

const num = (n: number) => (Math.round(n * 1000) / 1000).toLocaleString('en-IN', { maximumFractionDigits: 3 });

/** 1.5 kg, 500 g, 2 L, 750 ml, 3 packs, 12 pcs. */
export function fmtQty(qty: number | null | undefined, unit: GroceryUnit): string {
  if (qty === null || qty === undefined) return '—';
  if (unit === 'kg' && qty > 0 && qty < 1) return `${num(qty * 1000)} g`;
  if (unit === 'l' && qty > 0 && qty < 1) return `${num(qty * 1000)} ml`;
  if (unit === 'pack') return `${num(qty)} pack${qty === 1 ? '' : 's'}`;
  if (unit === 'piece') return `${num(qty)} pc${qty === 1 ? '' : 's'}`;
  return `${num(qty)} ${UNIT_LABEL[unit]}`;
}

/** ₹178/kg */
export function fmtUnitPrice(paise: number | null | undefined, unit: GroceryUnit): string {
  if (paise === null || paise === undefined) return '—';
  const r = paise / 100;
  const text = r >= 100 ? inr(r) : `₹${r.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
  return `${text}/${UNIT_LABEL[unit]}`;
}

// ---------------------------------------------------------------- lines editor

interface Draft {
  key: number;
  name: string;
  qty: string;
  unit: GroceryEntryUnit;
  amount: string; // ₹
}

let nextKey = 1;

/** Tap an item: adds a row for it; tap again: takes the row away while nothing is filled in. */
function toggleItem(drafts: Draft[], items: GroceryItem[], name: string): Draft[] {
  const it = itemFor(items, name);
  const label = it?.name ?? name.trim();
  const had = drafts.find((d) => d.name.toLowerCase() === label.toLowerCase());
  if (had) return had.qty || had.amount ? drafts : drafts.filter((d) => d !== had);
  return [...drafts, { key: nextKey++, name: label, qty: '', unit: it ? FITS[it.unit][0] : 'kg', amount: '' }];
}

const addedNames = (drafts: Draft[]) => new Set(drafts.map((d) => d.name.toLowerCase()));

/** Brings an error into view: the list can be longer than the pop-up. */
const intoView = (el: HTMLDivElement | null) => el?.scrollIntoView({ block: 'nearest' });

function itemFor(items: GroceryItem[], name: string): GroceryItem | undefined {
  const n = name.trim().toLowerCase();
  return n ? items.find((i) => i.name.toLowerCase() === n) : undefined;
}

type LineBody = { item_id?: number; name?: string; qty: number; unit: GroceryEntryUnit; amount: number };

/** The drafts as API lines, or an error message. Blank rows are left out. */
function toLines(drafts: Draft[], items: GroceryItem[]): LineBody[] | string {
  const out: LineBody[] = [];
  for (const d of drafts) {
    const qty = Number(d.qty);
    const amount = toPaise(d.amount || '0');
    if (!(qty > 0)) return `Enter how much ${d.name.trim()} you bought`;
    if (amount === null || amount < 0) return `Enter the price paid for ${d.name.trim()}`;
    const it = itemFor(items, d.name);
    if (it && !FITS[it.unit].includes(d.unit)) return `${it.name} is counted in ${UNIT_NAME[it.unit].toLowerCase()}`;
    out.push(it ? { item_id: it.id, qty, unit: d.unit, amount } : { name: d.name.trim(), qty, unit: d.unit, amount });
  }
  return out;
}

/** The list to pick from, and a row per picked item. `month` (YYYY-MM) = whose list comes first. */
function LinesEditor({ drafts, setDrafts, items, month }: { drafts: Draft[]; setDrafts: (f: (d: Draft[]) => Draft[]) => void; items: GroceryItem[]; month: string }) {
  const groups = useApi<GroceryGroup[]>('/groceries/groups');
  const list = useApi<GroceryMonth>(`/groceries/month?month=${month}`);
  const left = new Map((list.data?.rows ?? []).filter((r) => r.left > 0 && !r.done).map((r) => [r.item_id, fmtQty(r.left, r.unit)]));
  const update = (key: number, patch: Partial<Draft>) => setDrafts((ds) => ds.map((d) => (d.key === key ? { ...d, ...patch } : d)));
  return (
    <>
      <GroceryPicker items={items} groups={groups.data ?? []} left={left} added={addedNames(drafts)} onToggle={(name) => setDrafts((ds) => toggleItem(ds, items, name))} />
      {drafts.length > 0 && (
        <div className="groc-lines">
          <div className="groc-line head" aria-hidden>
            <span>Item</span><span>Qty</span><span>Unit</span><span className="r">Paid ₹</span><span />
          </div>
          {drafts.map((d) => {
            const it = itemFor(items, d.name);
            const units = it ? FITS[it.unit] : ALL_ENTRY;
            const qty = Number(d.qty);
            const paise = toPaise(d.amount || '');
            const [base, per] = PER[d.unit];
            const each = qty > 0 && paise ? Math.round(paise / (qty * per)) : null;
            return (
              <div key={d.key} className="groc-line">
                <div>
                  <div className="groc-line-name">{d.name}</div>
                  <div className="groc-line-hint">
                    {!it && <span className="badge brand">new item</span>}
                    {each !== null && <span>{fmtUnitPrice(each, base)}</span>}
                    {it?.last_price != null && <span>last {fmtUnitPrice(it.last_price, it.unit)}</span>}
                  </div>
                </div>
                <input className="inp" inputMode="decimal" value={d.qty} onChange={(e) => update(d.key, { qty: e.target.value })} aria-label={`Quantity of ${d.name}`} placeholder="Qty" />
                <select className="inp" value={d.unit} onChange={(e) => update(d.key, { unit: e.target.value as GroceryEntryUnit })} aria-label={`Unit of ${d.name}`}>
                  {units.map((u) => <option key={u} value={u}>{ENTRY_LABEL[u]}</option>)}
                </select>
                <input className="inp r" inputMode="decimal" value={d.amount} onChange={(e) => update(d.key, { amount: e.target.value })} aria-label={`Price paid for ${d.name} (₹)`} placeholder="₹ paid" />
                <button type="button" className="icon-btn" aria-label={`Remove ${d.name}`} onClick={() => setDrafts((ds) => ds.filter((x) => x.key !== d.key))}>
                  <Icon name="x" size={16} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

function linesTotal(drafts: Draft[]): number {
  return drafts.reduce((s, d) => s + (toPaise(d.amount || '0') ?? 0), 0);
}

// ---------------------------------------------------------------- items on a payment you recorded

/** Add or change the grocery items on an expense. */
export function PurchaseItemsDialog({ txnId, onClose }: { txnId: number; onClose: () => void }) {
  return (
    <Dialog onClose={onClose} label="Grocery items" width={640}>
      <PurchaseItemsBody txnId={txnId} />
    </Dialog>
  );
}

function PurchaseItemsBody({ txnId }: { txnId: number }) {
  const close = useDialogClose();
  const { bump } = useShell();
  const purchase = useApi<GroceryPurchase>(`/groceries/purchases/${txnId}`);
  const items = useApi<GroceryItem[]>('/groceries/items');
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const p = purchase.data;
  const loaded = useMemo<Draft[]>(
    () =>
      p
        ? p.lines.map((l) => ({ key: nextKey++, name: l.name, qty: String(l.qty), unit: l.unit as GroceryEntryUnit, amount: paiseToInput(l.amount) }))
        : [],
    [p],
  );
  const shown: Draft[] = drafts ?? loaded;
  const change = (f: (d: Draft[]) => Draft[]) => {
    setError(null);
    setDrafts((cur) => f(cur ?? loaded));
  };
  const total = linesTotal(shown);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const lines = toLines(shown, items.data ?? []);
    if (typeof lines === 'string') return setError(lines);
    setSaving(true);
    try {
      await api(`/groceries/purchases/${txnId}`, { method: 'PUT', body: { lines } });
      bump();
      close();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} style={{ display: 'contents' }}>
      <DrawerHead
        title="Grocery items"
        sub={p ? `${p.payee ?? p.category ?? 'Expense'} · ${fmtDate(p.date)} · ${inr(p.amount / 100)} from ${p.account}` : 'Loading…'}
        lead={<span className="ico" style={{ background: 'var(--mint-50)', color: 'var(--mint-600)' }}><Icon name="shopping-basket" size={20} /></span>}
      />
      <div className="drawer-body">
        {(error || purchase.error) && <div key={error} ref={intoView} className="form-error" role="alert">{error ?? purchase.error}</div>}
        <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
          Tap what this payment bought, then enter how much and the price paid. The payment&apos;s amount doesn&apos;t change.
        </p>
        {p && (
          <>
            <PurchaseNote p={p} items={items.data ?? []} added={addedNames(shown)} onToggle={(name) => change((ds) => toggleItem(ds, items.data ?? [], name))} />
            <LinesEditor drafts={shown} setDrafts={change} items={items.data ?? []} month={p.date.slice(0, 7)} />
          </>
        )}
        {p && (
          <div className="groc-sum">
            <div className="kv"><span className="k">Items</span><span className="v figure">{inr(total / 100)}</span></div>
            <div className="kv">
              <span className="k">{p.amount - total < 0 ? 'Discount' : 'Other / delivery'}</span>
              <span className="v figure">{inr(Math.abs(p.amount - total) / 100)}</span>
            </div>
            <div className="kv"><span className="k">Paid</span><span className="v figure">{inr(p.amount / 100)}</span></div>
          </div>
        )}
      </div>
      <div className="drawer-foot">
        <span className="spacer" />
        <Button variant="ghost" onClick={close}>Cancel</Button>
        <Button variant="primary" type="submit" disabled={saving || !p}>{saving ? 'Saving…' : 'Save items'}</Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- a new purchase

/** A purchase not recorded yet (cash at the kirana…): the payment and its items together. */
export function NewPurchaseDialog({ onClose, date }: { onClose: () => void; date?: string }) {
  return (
    <Dialog onClose={onClose} label="Add grocery purchase" width={640}>
      <NewPurchaseBody date={date} />
    </Dialog>
  );
}

function NewPurchaseBody({ date }: { date?: string }) {
  const close = useDialogClose();
  const { bump } = useShell();
  const accounts = useApi<Account[]>('/accounts?type=asset&type=cash&type=credit_card&include_inactive=false');
  const items = useApi<GroceryItem[]>('/groceries/items');
  const [f, setF] = useState({ date: date ?? todayIso(), accountId: '', shop: '', amount: '', notes: '' });
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const total = linesTotal(drafts);
  const change = (fn: (d: Draft[]) => Draft[]) => {
    setError(null);
    setDrafts(fn);
  };
  const accountId = f.accountId || (accounts.data?.find((a) => a.type === 'cash')?.id ?? accounts.data?.[0]?.id ?? '').toString();

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const lines = toLines(drafts, items.data ?? []);
    if (typeof lines === 'string') return setError(lines);
    if (!lines.length) return setError('Add at least one item');
    if (!accountId) return setError('Choose the account you paid from');
    const amount = f.amount ? toPaise(f.amount) : null;
    if (f.amount && (amount === null || amount <= 0)) return setError('Enter the amount paid in ₹');
    setSaving(true);
    try {
      await api('/groceries/purchases', {
        method: 'POST',
        body: { date: f.date, account_id: Number(accountId), shop: f.shop || null, amount, notes: f.notes || null, lines },
      });
      bump();
      close();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} style={{ display: 'contents' }}>
      <DrawerHead
        title="Add grocery purchase"
        sub="Records the payment (an expense in Groceries) with its items"
        lead={<span className="ico" style={{ background: 'var(--mint-50)', color: 'var(--mint-600)' }}><Icon name="shopping-basket" size={20} /></span>}
      />
      <div className="drawer-body">
        {error && <div key={error} ref={intoView} className="form-error" role="alert">{error}</div>}
        <div className="row3">
          <div className="field">
            <label htmlFor="gp-date">Date</label>
            <input id="gp-date" type="date" className="inp" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} required />
          </div>
          <div className="field">
            <label htmlFor="gp-acc">Paid from</label>
            <select id="gp-acc" className="inp" value={accountId} onChange={(e) => setF({ ...f, accountId: e.target.value })}>
              {(accounts.data ?? []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="gp-shop">Shop <span className="muted" style={{ fontWeight: 400 }}>(optional)</span></label>
            <input id="gp-shop" className="inp" value={f.shop} onChange={(e) => setF({ ...f, shop: e.target.value })} maxLength={120} placeholder="e.g. Local kirana" />
          </div>
        </div>
        <LinesEditor drafts={drafts} setDrafts={change} items={items.data ?? []} month={(f.date || todayIso()).slice(0, 7)} />
        <div className="row2" style={{ marginTop: 14 }}>
          <div className="field">
            <label htmlFor="gp-amt">Amount paid (₹)</label>
            <input id="gp-amt" className="inp" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} placeholder={total ? `${paiseToInput(total)} (items added up)` : 'Items added up'} />
            <div className="hint">Leave empty to use the items&apos; total. More than the items = delivery / other.</div>
          </div>
          <div className="field">
            <label htmlFor="gp-notes">Notes <span className="muted" style={{ fontWeight: 400 }}>(optional)</span></label>
            <input id="gp-notes" className="inp" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
          </div>
        </div>
      </div>
      <div className="drawer-foot">
        <span className="muted" style={{ fontSize: 13 }}>Items: <b className="figure">{inr(total / 100)}</b></span>
        <span className="spacer" />
        <Button variant="ghost" onClick={close}>Cancel</Button>
        <Button variant="primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save purchase'}</Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- an item

export function ItemDialog({ item, groups, onClose }: { item?: GroceryItem; groups: GroceryGroup[]; onClose: () => void }) {
  return (
    <Dialog onClose={onClose} label={item ? `Item: ${item.name}` : 'Add grocery item'} width={480}>
      <ItemBody item={item} groups={groups} />
    </Dialog>
  );
}

function ItemBody({ item, groups }: { item?: GroceryItem; groups: GroceryGroup[] }) {
  const close = useDialogClose();
  const { bump } = useShell();
  const [f, setF] = useState({
    name: item?.name ?? '',
    groupId: item?.group_id ? String(item.group_id) : groups[0] ? String(groups[0].id) : '',
    unit: (item?.unit ?? 'kg') as GroceryUnit,
    monthly: item?.monthly_qty != null ? String(item.monthly_qty) : '',
    price: item?.expected_price != null ? paiseToInput(item.expected_price) : '',
    active: item?.active ?? true,
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const locked = !!item && item.purchases > 0; // unit fixed once bought

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const monthly = f.monthly ? Number(f.monthly) : null;
    if (monthly !== null && !(monthly >= 0)) return setError('Monthly quantity must be a number');
    const price = f.price ? toPaise(f.price) : null;
    if (f.price && price === null) return setError('Expected price must be in ₹');
    const body = { name: f.name, group_id: f.groupId ? Number(f.groupId) : null, unit: f.unit, monthly_qty: monthly || null, expected_price: price, active: f.active };
    setSaving(true);
    try {
      if (item) await api(`/groceries/items/${item.id}`, { method: 'PUT', body });
      else await api('/groceries/items', { method: 'POST', body });
      bump();
      close();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!item) return;
    if (!confirmDelete) return setConfirmDelete(true);
    setSaving(true);
    try {
      await api(`/groceries/items/${item.id}`, { method: 'DELETE' });
      bump();
      close();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
      setConfirmDelete(false);
    }
  };

  const unitWord = { kg: 'kg', l: 'litre', pack: 'pack', piece: 'piece' }[f.unit];
  return (
    <form onSubmit={save} style={{ display: 'contents' }}>
      <DrawerHead
        title={item ? item.name : 'Add grocery item'}
        sub={item?.last_price != null ? `Last bought ${fmtUnitPrice(item.last_price, item.unit)}${item.last_shop ? ` at ${item.last_shop}` : ''}${item.last_bought ? `, ${fmtDate(item.last_bought)}` : ''}` : 'Rice, milk, toor dal…'}
        lead={<span className="ico" style={{ background: 'var(--mint-50)', color: 'var(--mint-600)' }}><Icon name="shopping-basket" size={20} /></span>}
      />
      <div className="drawer-body">
        {error && <div className="form-error" role="alert">{error}</div>}
        <div className="field">
          <label htmlFor="gi-name">Name</label>
          <input id="gi-name" className="inp" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required maxLength={80} placeholder="e.g. Toor dal" />
        </div>
        <div className="row2">
          <div className="field">
            <label htmlFor="gi-group">Group</label>
            <select id="gi-group" className="inp" value={f.groupId} onChange={(e) => setF({ ...f, groupId: e.target.value })}>
              <option value="">No group</option>
              {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="gi-unit">Counted in</label>
            <select id="gi-unit" className="inp" value={f.unit} disabled={locked} onChange={(e) => setF({ ...f, unit: e.target.value as GroceryUnit })}>
              {(Object.keys(UNIT_NAME) as GroceryUnit[]).map((u) => <option key={u} value={u}>{UNIT_NAME[u]}</option>)}
            </select>
            {locked && <div className="hint">Fixed: it has purchases.</div>}
          </div>
        </div>
        <div className="row2">
          <div className="field">
            <label htmlFor="gi-monthly">Needed each month ({UNIT_LABEL[f.unit]})</label>
            <input id="gi-monthly" className="inp" inputMode="decimal" value={f.monthly} onChange={(e) => setF({ ...f, monthly: e.target.value })} placeholder="Not on the list" />
          </div>
          <div className="field">
            <label htmlFor="gi-price">Expected price (₹ per {unitWord})</label>
            <input id="gi-price" className="inp" inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} placeholder={item?.last_price != null ? `Last: ${paiseToInput(item.last_price)}` : 'From the app / shop'} />
          </div>
        </div>
        <div className="hint" style={{ marginTop: -6, marginBottom: 14 }}>
          With a monthly quantity the item is on your standing list. Without an expected price, the last price you paid is used for the estimate.
        </div>
        <label className="check-row" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Active (shown in lists and suggestions)
        </label>
      </div>
      <div className="drawer-foot">
        {item && (
          <Button variant={confirmDelete ? 'primary' : 'ghost'} icon="trash-2" onClick={remove} disabled={saving} className={confirmDelete ? 'btn-danger' : ''}>
            {confirmDelete ? 'Confirm delete' : 'Delete'}
          </Button>
        )}
        <span className="spacer" />
        <Button variant="ghost" onClick={close}>Cancel</Button>
        <Button variant="primary" type="submit" disabled={saving}>{saving ? 'Saving…' : item ? 'Save' : 'Add item'}</Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- groups

export function GroupsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog onClose={onClose} label="Grocery groups" width={460}>
      <GroupsBody />
    </Dialog>
  );
}

function GroupsBody() {
  const close = useDialogClose();
  const { bump } = useShell();
  const groups = useApi<GroceryGroup[]>('/groceries/groups');
  const [names, setNames] = useState<Record<number, string>>({});
  const [added, setAdded] = useState('');
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      bump();
    } catch (err) {
      setError((err as Error).message);
    }
  };
  return (
    <>
      <DrawerHead title="Grocery groups" sub="Rename, add or remove. Items in a removed group stay, without a group." />
      <div className="drawer-body">
        {error && <div className="form-error" role="alert">{error}</div>}
        {(groups.data ?? []).map((g) => {
          const v = names[g.id] ?? g.name;
          return (
            <div key={g.id} className="groc-group-row">
              <input className="inp" value={v} aria-label={`Name of ${g.name}`} maxLength={60} onChange={(e) => setNames({ ...names, [g.id]: e.target.value })} />
              <span className="muted" style={{ fontSize: 12, minWidth: 54 }}>{g.item_count} item{g.item_count === 1 ? '' : 's'}</span>
              {v.trim() && v !== g.name && <Button size="sm" onClick={() => run(() => api(`/groceries/groups/${g.id}`, { method: 'PUT', body: { name: v } }))}>Save</Button>}
              <button type="button" className="icon-btn" aria-label={`Remove ${g.name}`} onClick={() => run(() => api(`/groceries/groups/${g.id}`, { method: 'DELETE' }))}>
                <Icon name="trash-2" size={16} />
              </button>
            </div>
          );
        })}
        <form
          className="groc-group-row"
          style={{ marginTop: 12 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (added.trim()) run(() => api('/groceries/groups', { method: 'POST', body: { name: added } }).then(() => setAdded('')));
          }}
        >
          <input className="inp" value={added} onChange={(e) => setAdded(e.target.value)} placeholder="New group" maxLength={60} aria-label="New group" />
          <Button type="submit" icon="plus" size="sm">Add</Button>
        </form>
      </div>
      <div className="drawer-foot">
        <span className="spacer" />
        <Button variant="primary" onClick={close}>Done</Button>
      </div>
    </>
  );
}

/** Items grouped in group order (no group last). */
export function useGrouped<T extends { group: string | null }>(rows: T[], groups: GroceryGroup[]): [string, T[]][] {
  return useMemo(() => {
    const order = new Map(groups.map((g, i) => [g.name, i]));
    const by = new Map<string, T[]>();
    for (const r of rows) {
      const k = r.group ?? 'No group';
      by.set(k, [...(by.get(k) ?? []), r]);
    }
    return [...by.entries()].sort((a, b) => (order.get(a[0]) ?? 1e6) - (order.get(b[0]) ?? 1e6));
  }, [rows, groups]);
}
