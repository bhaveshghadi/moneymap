'use client';
import { useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { api, qs, replaceQuery } from '../lib/api';
import { useApi, useShell } from '../contexts/ShellCtx';
import type { GroceryGroup, GroceryItem, GroceryMonth, GroceryMonthRow, GroceryPrices, GroceryReport } from '../lib/types';
import { currentMonth, fmtDate, inr, monthLabel, rs, shiftMonth } from '../lib/format';
import { Button } from '../primitives/Button';
import { Money } from '../primitives/Money';
import { StatCard } from '../primitives/StatCard';
import { Skeleton } from '../primitives/Skeleton';
import { EmptyState } from '../primitives/EmptyState';
import { ErrorState } from '../primitives/ErrorState';
import { Icon } from '../primitives/Icon';
import { Tabs } from '../primitives/Tabs';
import { PageHelp } from '../shared/PageHelp';
import { GroupsDialog, ItemDialog, NewPurchaseDialog, PurchaseItemsDialog, fmtQty, fmtUnitPrice, useGrouped } from '../shared/Groceries';

type View = '' | 'items' | 'reports';

export function GroceriesPage() {
  const sp = useSearchParams();
  const pathname = usePathname();
  const view = (['items', 'reports'].includes(sp.get('view') ?? '') ? sp.get('view') : '') as View;
  const [month, setMonth] = useState(currentMonth());
  const [adding, setAdding] = useState(false);
  const setView = (v: string) => replaceQuery(pathname, qs({ view: v || null }));

  return (
    <div className="content-wrap fade-in">
      <div className="page-head">
        <div>
          <h1>Groceries <PageHelp id="groceries" /></h1>
          <p>What the house needs each month, what you bought and what it cost.</p>
        </div>
        <div className="actions">
          {view !== 'items' && (
            <div className="month-nav">
              <button className="icon-btn" aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))}>
                <Icon name="chevron-left" size={18} />
              </button>
              <span className="lbl">{monthLabel(month)}</span>
              <button className="icon-btn" aria-label="Next month" onClick={() => setMonth(shiftMonth(month, 1))}>
                <Icon name="chevron-right" size={18} />
              </button>
            </div>
          )}
          <Button variant="primary" icon="plus" onClick={() => setAdding(true)}>Add purchase</Button>
        </div>
      </div>

      <Tabs
        tabs={[
          { id: '', label: 'This month' },
          { id: 'items', label: 'Items' },
          { id: 'reports', label: 'Reports' },
        ]}
        active={view}
        onChange={setView}
        aria-label="Groceries views"
      />

      {view === 'items' ? <ItemsView /> : view === 'reports' ? <ReportsView month={month} /> : <MonthView month={month} />}
      {adding && <NewPurchaseDialog onClose={() => setAdding(false)} date={month === currentMonth() ? undefined : `${month}-01`} />}
    </div>
  );
}

// ---------------------------------------------------------------- this month

function MonthView({ month }: { month: string }) {
  const { data, error, reload } = useApi<GroceryMonth>(`/groceries/month?month=${month}`);
  const groups = useApi<GroceryGroup[]>('/groceries/groups');
  const items = useApi<GroceryItem[]>('/groceries/items');
  const [itemsOf, setItemsOf] = useState<number | null>(null);
  const grouped = useGrouped(data?.rows ?? [], groups.data ?? []);

  if (error) return <div className="card"><ErrorState message={error} onRetry={reload} /></div>;
  if (!data) {
    return (
      <>
        <div className="grid-3 stat-grid"><Skeleton variant="stat" count={3} /></div>
        <Skeleton variant="block" height={260} />
      </>
    );
  }
  const b = data.budget;
  const toBuy = data.rows.filter((r) => r.needed && !r.done);
  return (
    <>
      <div className="grid-3 stat-grid">
        <StatCard
          lbl="Spent on groceries"
          icon="shopping-basket"
          val={<Money amount={rs(data.grocery_spend)} compact />}
          sub={b ? (b.limit !== null ? `${b.name} budget: ${inr(rs(b.spent))} of ${inr(rs(b.limit))}` : `${b.name} budget: no amount this month`) : `${data.purchases.length} payment${data.purchases.length === 1 ? '' : 's'}`}
          accent={b && b.limit !== null && b.spent > b.limit ? 'var(--red-600)' : undefined}
        />
        <StatCard lbl="List estimate" icon="clipboard-list" val={<Money amount={rs(data.estimate)} compact />} sub="The month's list at expected / last prices" />
        <StatCard
          lbl="Entered item by item"
          icon="list-checks"
          val={<Money amount={rs(data.itemised)} compact />}
          sub={data.grocery_spend ? `${Math.round((data.itemised * 100) / data.grocery_spend)}% of the spend` : 'Add items to your purchases'}
        />
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head">
          <h3>Monthly list</h3>
          <span className="muted" style={{ fontSize: 13 }}>{toBuy.length ? `${toBuy.length} still to buy` : data.rows.length ? 'All bought' : ''}</span>
        </div>
        {data.rows.length === 0 ? (
          <EmptyState
            icon="clipboard-list"
            title="No monthly list yet"
            body="In Items, give each thing the house needs a monthly quantity (rice 10 kg, milk 30 L…). It shows up here every month, with what you've bought against it."
          />
        ) : (
          <div className="tbl-wrap" style={{ padding: '6px 6px 6px' }}>
            <table className="tbl groc-month">
              <thead>
                <tr>
                  <th style={{ width: 36 }} aria-label="Got it" />
                  <th>Item</th>
                  <th className="r">Needed</th>
                  <th className="r">Bought</th>
                  <th className="r hide-sm">Left</th>
                  <th className="r hide-sm">Estimate</th>
                  <th className="r hide-sm">Spent</th>
                </tr>
              </thead>
              <tbody>
                {grouped.map(([g, rows]) => (
                  <MonthGroup key={g} name={g} rows={rows} month={month} />
                ))}
              </tbody>
            </table>
          </div>
        )}
        <AddToMonth month={month} items={items.data ?? []} rows={data.rows} />
      </div>

      <div className="card">
        <div className="card-head"><h3>Grocery payments</h3></div>
        {data.purchases.length === 0 ? (
          <p className="muted" style={{ padding: '0 20px 18px', margin: 0 }}>
            No grocery payments in {monthLabel(month)}. Payments in Groceries or Quick Commerce show here; add their items to track prices.
          </p>
        ) : (
          <div className="tbl-wrap" style={{ padding: '6px' }}>
            <table className="tbl">
              <tbody>
                {data.purchases.map((p) => (
                  <tr key={p.transaction_id} className="click" onClick={() => setItemsOf(p.transaction_id)}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{p.payee ?? 'Groceries'}</div>
                      <div className="muted" style={{ fontSize: 12 }}>{fmtDate(p.date)}</div>
                    </td>
                    <td className="r">
                      {p.line_count ? (
                        <span className="muted" style={{ fontSize: 13 }}>{p.line_count} item{p.line_count === 1 ? '' : 's'}{p.itemised !== p.amount ? ` · ${inr(rs(p.itemised))}` : ''}</span>
                      ) : (
                        <span className="badge brand"><Icon name="plus" size={12} /> Add items</span>
                      )}
                    </td>
                    <td className="r figure"><Money amount={rs(p.amount)} interactive={false} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {itemsOf !== null && <PurchaseItemsDialog txnId={itemsOf} onClose={() => setItemsOf(null)} />}
    </>
  );
}

function MonthGroup({ name, rows, month }: { name: string; rows: GroceryMonthRow[]; month: string }) {
  return (
    <>
      <tr className="cat-group"><td colSpan={7}>{name}</td></tr>
      {rows.map((r) => <MonthRowView key={r.item_id} r={r} month={month} />)}
    </>
  );
}

function MonthRowView({ r, month }: { r: GroceryMonthRow; month: string }) {
  const { bump } = useShell();
  const [qty, setQty] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const own = r.one_off || r.changed; // this month has its own quantity
  const path = `/groceries/month/${month}/items/${r.item_id}`;
  const send = async (body: { qty: number | null; done: boolean } | null) => {
    setBusy(true);
    try {
      if (body === null) await api(path, { method: 'DELETE' });
      else await api(path, { method: 'PUT', body });
      bump();
    } finally {
      setBusy(false);
      setQty(null);
    }
  };
  const saveQty = () => {
    if (qty === null) return;
    const v = qty.trim() === '' ? null : Number(qty);
    if (v !== null && !(v >= 0)) return setQty(null);
    if (v === r.needed) return setQty(null);
    if (v === null || (v === r.standing && !r.ticked)) return send(r.standing !== null ? null : { qty: v, done: r.ticked });
    send({ qty: v, done: r.ticked });
  };
  const status = r.done ? 'done' : r.bought > 0 ? 'part' : '';
  return (
    <tr className={`groc-row ${status}`} style={{ opacity: busy ? 0.6 : 1 }}>
      <td>
        <input
          type="checkbox"
          checked={r.done}
          disabled={busy || (r.done && !r.ticked)}
          title={r.done && !r.ticked ? 'Bought what was needed' : 'Got it (bought without entering the items)'}
          aria-label={`Got ${r.name}`}
          onChange={(e) => send({ qty: own ? r.needed : null, done: e.target.checked })}
        />
      </td>
      <td>
        <div style={{ fontWeight: 600 }}>{r.name}</div>
        <div className="muted" style={{ fontSize: 12 }}>
          {r.one_off ? 'Only this month' : r.changed ? <>Usually {fmtQty(r.standing, r.unit)} · <button type="button" className="linkish" onClick={() => send(null)}>reset</button></> : r.price !== null ? fmtUnitPrice(r.price, r.unit) : ''}
          {r.one_off && <> · <button type="button" className="linkish" onClick={() => send(null)}>remove</button></>}
        </div>
        {r.spent > 0 && <div className="only-sm muted figure" style={{ fontSize: 12 }}>{inr(rs(r.spent))} spent</div>}
        
      </td>
      <td className="r">
        <span className="groc-qty">
          <input
            className="inp"
            inputMode="decimal"
            value={qty ?? (r.needed ?? '').toString()}
            aria-label={`${r.name} needed this month`}
            onChange={(e) => setQty(e.target.value)}
            onBlur={saveQty}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          />
          <span className="muted">{r.unit === 'l' ? 'L' : r.unit === 'piece' ? 'pc' : r.unit}</span>
        </span>
      </td>
      <td className="r figure">{r.bought ? fmtQty(r.bought, r.unit) : <span className="muted">—</span>}</td>
      <td className="r figure hide-sm">{r.needed ? (r.left && !r.done ? fmtQty(r.left, r.unit) : <Icon name="check" size={14} color="var(--mint-600)" />) : <span className="muted">—</span>}</td>
      <td className="r figure hide-sm">{r.estimate !== null ? <Money amount={rs(r.estimate)} interactive={false} /> : <span className="muted">—</span>}</td>
      <td className="r figure hide-sm">{r.spent ? <Money amount={rs(r.spent)} interactive={false} /> : <span className="muted">—</span>}</td>
    </tr>
  );
}

function AddToMonth({ month, items, rows }: { month: string; items: GroceryItem[]; rows: GroceryMonthRow[] }) {
  const { bump } = useShell();
  const listed = new Set(rows.filter((r) => r.needed !== null).map((r) => r.item_id));
  const options = items.filter((i) => i.active && !listed.has(i.id));
  const [itemId, setItemId] = useState('');
  const [qty, setQty] = useState('');
  const [error, setError] = useState<string | null>(null);
  if (!options.length) return null;
  const it = options.find((i) => String(i.id) === itemId);
  const add = async () => {
    const v = Number(qty);
    if (!it || !(v > 0)) return setError('Pick an item and how much');
    setError(null);
    try {
      await api(`/groceries/month/${month}/items/${it.id}`, { method: 'PUT', body: { qty: v, done: false } });
      setItemId('');
      setQty('');
      bump();
    } catch (err) {
      setError((err as Error).message);
    }
  };
  return (
    <div className="groc-add">
      <span className="muted" style={{ fontSize: 13 }}>Only this month:</span>
      <select className="inp" value={itemId} onChange={(e) => setItemId(e.target.value)} aria-label="Item to add this month">
        <option value="">Add an item…</option>
        {options.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
      </select>
      <input className="inp" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} placeholder={it ? `Qty (${it.unit === 'l' ? 'L' : it.unit})` : 'Qty'} aria-label="Quantity this month" style={{ width: 110 }} />
      <Button size="sm" icon="plus" onClick={add}>Add</Button>
      {error && <span className="form-error" style={{ margin: 0 }}>{error}</span>}
    </div>
  );
}

// ---------------------------------------------------------------- items

function ItemsView() {
  const items = useApi<GroceryItem[]>('/groceries/items');
  const groups = useApi<GroceryGroup[]>('/groceries/groups');
  const [editing, setEditing] = useState<{ item?: GroceryItem } | null>(null);
  const [groupsOpen, setGroupsOpen] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const shown = (items.data ?? []).filter((i) => showHidden || i.active);
  const grouped = useGrouped(shown, groups.data ?? []);
  const hidden = (items.data ?? []).filter((i) => !i.active).length;

  if (items.error) return <div className="card"><ErrorState message={items.error} onRetry={items.reload} /></div>;
  if (!items.data || !groups.data) return <Skeleton variant="block" height={260} />;
  return (
    <>
      <div className="card">
        <div className="card-head">
          <h3>Your items</h3>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {hidden > 0 && <Button size="sm" variant="ghost" onClick={() => setShowHidden(!showHidden)}>{showHidden ? 'Hide inactive' : `Show inactive (${hidden})`}</Button>}
            <Button size="sm" icon="folder" onClick={() => setGroupsOpen(true)}>Groups</Button>
            <Button size="sm" variant="primary" icon="plus" onClick={() => setEditing({})}>Add item</Button>
          </div>
        </div>
        {shown.length === 0 ? (
          <EmptyState
            icon="shopping-basket"
            title="No items yet"
            body="Add what you buy: rice, atta, milk, toor dal, oil… with how much the house needs each month. Items you type on a purchase are added too."
            action={{ label: 'Add item', onClick: () => setEditing({}) }}
          />
        ) : (
          <div className="tbl-wrap" style={{ padding: '6px' }}>
            <table className="tbl">
              <thead>
                <tr>
                  <th>Item</th>
                  <th className="r">Each month</th>
                  <th className="r hide-sm">Expected</th>
                  <th className="r">Last paid</th>
                </tr>
              </thead>
              <tbody>
                {grouped.map(([g, rows]) => (
                  <ItemGroup key={g} name={g} rows={rows} onOpen={(item) => setEditing({ item })} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {editing && <ItemDialog item={editing.item} groups={groups.data} onClose={() => setEditing(null)} />}
      {groupsOpen && <GroupsDialog onClose={() => setGroupsOpen(false)} />}
    </>
  );
}

function ItemGroup({ name, rows, onOpen }: { name: string; rows: GroceryItem[]; onOpen: (i: GroceryItem) => void }) {
  return (
    <>
      <tr className="cat-group"><td colSpan={4}>{name}</td></tr>
      {rows.map((i) => (
        <tr key={i.id} className="click" onClick={() => onOpen(i)} style={{ opacity: i.active ? 1 : 0.55 }}>
          <td>
            <div style={{ fontWeight: 600 }}>{i.name}</div>
            <div className="muted" style={{ fontSize: 12 }}>{i.purchases ? `${i.purchases} purchase${i.purchases === 1 ? '' : 's'}` : 'Not bought yet'}</div>
          </td>
          <td className="r figure">{i.monthly_qty ? fmtQty(i.monthly_qty, i.unit) : <span className="muted">—</span>}</td>
          <td className="r figure hide-sm">{fmtUnitPrice(i.expected_price, i.unit)}</td>
          <td className="r">
            <div className="figure">{fmtUnitPrice(i.last_price, i.unit)}</div>
            {i.last_bought && <div className="muted" style={{ fontSize: 12 }}>{i.last_shop ? `${i.last_shop}, ` : ''}{fmtDate(i.last_bought)}</div>}
          </td>
        </tr>
      ))}
    </>
  );
}

// ---------------------------------------------------------------- reports

function change(now: number, before: number): { text: string; tone: string } | null {
  if (!before) return null;
  const pct = Math.round(((now - before) * 100) / before);
  if (pct === 0) return { text: 'same', tone: 'neutral' };
  return { text: `${pct > 0 ? '+' : '−'}${Math.abs(pct)}%`, tone: pct > 0 ? 'red' : 'mint' };
}

function ReportsView({ month }: { month: string }) {
  const report = useApi<GroceryReport>(`/groceries/report?month=${month}`);
  const prices = useApi<GroceryPrices[]>('/groceries/prices');
  const [open, setOpen] = useState<number | null>(null);
  const r = report.data;
  if (report.error) return <div className="card"><ErrorState message={report.error} onRetry={report.reload} /></div>;
  if (!r) return <Skeleton variant="block" height={300} />;
  const max = Math.max(1, ...r.trend.map((t) => t.spend));
  const ch = change(r.spend, r.prev_spend);
  return (
    <>
      <div className="card">
        <div className="card-head">
          <h3>Grocery spend</h3>
          <span className="muted" style={{ fontSize: 13 }}>
            {monthLabel(month)}: <b className="figure">{inr(rs(r.spend))}</b>
            {ch && <span className={`badge ${ch.tone}`} style={{ marginLeft: 8 }}>{ch.text} vs last month</span>}
          </span>
        </div>
        <div className="groc-trend" role="list" aria-label="Grocery spend, last 6 months">
          {r.trend.map((t) => (
            <div key={t.month} className={`groc-trend-row${t.month === month ? ' on' : ''}`} role="listitem">
              <span className="m">{monthLabel(t.month).slice(0, 3)} {t.month.slice(2, 4)}</span>
              <span className="bar" title={`${inr(rs(t.spend))}, ${inr(rs(t.itemised))} entered item by item`}>
                <span className="all" style={{ width: `${(t.spend * 100) / max}%` }} />
                <span className="items" style={{ width: `${(Math.min(t.itemised, t.spend) * 100) / max}%` }} />
              </span>
              <span className="v figure">{t.spend ? inr(rs(t.spend)) : '—'}</span>
            </div>
          ))}
          <div className="groc-legend muted"><span className="sw items" /> entered item by item <span className="sw all" /> rest of the grocery spend</div>
        </div>
      </div>

      <div className="grid-2e">
        <div className="card">
          <div className="card-head"><h3>By group</h3><span className="muted" style={{ fontSize: 12 }}>items you entered</span></div>
          {r.groups.length === 0 ? (
            <p className="muted" style={{ padding: '0 20px 18px', margin: 0 }}>Add items to your purchases to see where the money goes.</p>
          ) : (
            <div className="tbl-wrap" style={{ padding: 6 }}>
              <table className="tbl">
                <thead><tr><th>Group</th><th className="r">This month</th><th className="r">Last month</th></tr></thead>
                <tbody>
                  {r.groups.map((g) => {
                    const c = change(g.spent, g.prev);
                    return (
                      <tr key={g.group}>
                        <td>{g.group}</td>
                        <td className="r figure">{inr(rs(g.spent))} {c && <span className={`badge ${c.tone}`}>{c.text}</span>}</td>
                        <td className="r figure muted">{g.prev ? inr(rs(g.prev)) : '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <div className="card">
          <div className="card-head"><h3>By item</h3><span className="muted" style={{ fontSize: 12 }}>avg price paid</span></div>
          {r.items.length === 0 ? (
            <p className="muted" style={{ padding: '0 20px 18px', margin: 0 }}>No items entered for {monthLabel(month)} or the month before.</p>
          ) : (
            <div className="tbl-wrap" style={{ padding: 6 }}>
              <table className="tbl">
                <thead><tr><th>Item</th><th className="r">Bought</th><th className="r">Spent</th><th className="r hide-sm">Price</th></tr></thead>
                <tbody>
                  {r.items.map((i) => {
                    const c = i.avg_price !== null && i.prev_avg_price !== null ? change(i.avg_price, i.prev_avg_price) : null;
                    return (
                      <tr key={i.item_id}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{i.name}</div>
                          <div className="muted" style={{ fontSize: 12 }}>last month {i.prev_qty ? `${fmtQty(i.prev_qty, i.unit)} · ${inr(rs(i.prev_spent))}` : '—'}</div>
                        </td>
                        <td className="r figure">{i.qty ? fmtQty(i.qty, i.unit) : '—'}</td>
                        <td className="r figure">{i.spent ? inr(rs(i.spent)) : '—'}</td>
                        <td className="r figure hide-sm">{fmtUnitPrice(i.avg_price, i.unit)} {c && c.text !== 'same' && <span className={`badge ${c.tone}`}>{c.text}</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-head"><h3>Price changes</h3><span className="muted" style={{ fontSize: 12 }}>latest price vs the 90 days before it</span></div>
        {!prices.data ? (
          <Skeleton variant="block" height={120} />
        ) : prices.data.length === 0 ? (
          <p className="muted" style={{ padding: '0 20px 18px', margin: 0 }}>Prices show up once you&apos;ve entered items on your purchases.</p>
        ) : (
          <div className="tbl-wrap" style={{ padding: 6 }}>
            <table className="tbl">
              <thead><tr><th>Item</th><th className="r">Latest</th><th className="r hide-sm">Before</th><th className="r">Change</th></tr></thead>
              <tbody>
                {prices.data.map((p) => {
                  const pct = p.change_pct;
                  const tone = pct === null ? '' : pct >= 10 ? 'red' : pct <= -10 ? 'mint' : 'neutral';
                  const last = p.points[p.points.length - 1];
                  return (
                    <PriceRow key={p.item_id} p={p} tone={tone} last={last} open={open === p.item_id} onToggle={() => setOpen(open === p.item_id ? null : p.item_id)} />
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

function PriceRow({ p, tone, last, open, onToggle }: { p: GroceryPrices; tone: string; last: GroceryPrices['points'][number]; open: boolean; onToggle: () => void }) {
  const pct = p.change_pct;
  return (
    <>
      <tr className="click" onClick={onToggle} aria-expanded={open}>
        <td>
          <div style={{ fontWeight: 600 }}><Icon name={open ? 'chevron-down' : 'chevron-right'} size={14} /> {p.name}</div>
          <div className="muted" style={{ fontSize: 12 }}>{last.shop ? `${last.shop}, ` : ''}{fmtDate(last.date)}</div>
        </td>
        <td className="r figure">{fmtUnitPrice(p.latest, p.unit)}</td>
        <td className="r figure muted hide-sm">{fmtUnitPrice(p.before, p.unit)}</td>
        <td className="r">{pct === null ? <span className="muted">—</span> : <span className={`badge ${tone}`}>{pct > 0 ? '+' : pct < 0 ? '−' : ''}{Math.abs(pct)}%</span>}</td>
      </tr>
      {open && (
        <tr className="groc-points">
          <td colSpan={4}>
            {[...p.points].reverse().map((pt, i) => (
              <div key={i} className="kv">
                <span className="k">{fmtDate(pt.date)}{pt.shop ? ` · ${pt.shop}` : ''} · {fmtQty(pt.qty, p.unit)}</span>
                <span className="v figure">{fmtUnitPrice(pt.unit_price, p.unit)}</span>
              </div>
            ))}
          </td>
        </tr>
      )}
    </>
  );
}
