'use client';
import { useState, type KeyboardEvent } from 'react';
import type { GroceryGroup, GroceryItem, GroceryPurchase } from '../lib/types';
import { Icon } from '../primitives/Icon';

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

// ---------------------------------------------------------------- items named in a note

const SMALL = new Set(['and', 'the', 'for', 'from', 'with', 'of', 'to', 'in', 'at', 'on']);
const one = (w: string) => (w.length > 4 && w.endsWith('oes') ? w.slice(0, -2) : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
const words = (text: string) =>
  text.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w.length > 1 && !SMALL.has(w)).map(one);

/** Your items a note mentions: every word of the item is in it ("toor dal 1kg"), or a part of the
 * note is a piece of the item's name ("milk, dal" finds Amul milk and Toor dal). */
export function mentioned(text: string, items: GroceryItem[]): GroceryItem[] {
  const all = new Set(words(text));
  const parts = text.split(/[,;+&\n]|\band\b/i).map(words).filter((p) => p.length > 0);
  return items.filter((i) => {
    const name = words(i.name);
    return name.length > 0 && (name.every((w) => all.has(w)) || parts.some((p) => p.every((w) => name.includes(w))));
  });
}

/** What the payment already says, with the items it mentions as buttons. */
export function PurchaseNote({ p, items, added, onToggle }: { p: GroceryPurchase; items: GroceryItem[]; added: Set<string>; onToggle: (name: string) => void }) {
  const say = p.description.trim();
  const plain = [p.category, p.payee].some((x) => x && same(x, say)); // only repeats the category or the shop
  const note = [plain ? '' : say, p.notes?.trim() ?? ''].filter(Boolean);
  if (!note.length && !p.tags.length) return null;
  const found = mentioned(note.join('\n'), items.filter((i) => i.active)).slice(0, 12);
  return (
    <div className="groc-note">
      <div className="groc-pick-label">On this transaction</div>
      {note.map((t) => <p key={t}>{t}</p>)}
      {p.tags.length > 0 && <p className="muted">{p.tags.map((t) => `#${t}`).join(' ')}</p>}
      {found.length > 0 && (
        <div className="groc-chips" role="group" aria-label="Items in the note">
          {found.map((i) => <Chip key={i.id} name={i.name} on={added.has(i.name.toLowerCase())} onClick={() => onToggle(i.name)} />)}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- the list

function Chip({ name, extra, on, onClick }: { name: string; extra?: string; on: boolean; onClick: () => void }) {
  return (
    <button type="button" className={`groc-chip ${on ? 'on' : ''}`} aria-pressed={on} onClick={onClick}>
      <Icon name={on ? 'check' : 'plus'} size={13} />
      {name}
      {extra && <span className="n">{extra}</span>}
    </button>
  );
}

/** Your groceries by group, what's left on the month's list first. `left`: item id -> "2 kg" still to buy. */
export function GroceryPicker({
  items,
  groups,
  left,
  added,
  onToggle,
}: {
  items: GroceryItem[];
  groups: GroceryGroup[];
  left: Map<number, string>;
  added: Set<string>;
  onToggle: (name: string) => void;
}) {
  const [q, setQ] = useState('');
  const text = q.trim();
  const active = items.filter((i) => i.active);
  const hits = active
    .filter((i) => i.name.toLowerCase().includes(text.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name));
  const exact = items.some((i) => same(i.name, text));
  const due = hits.filter((i) => left.has(i.id));
  const rest = hits.filter((i) => !left.has(i.id));
  const known = new Set(groups.map((g) => g.id));
  const sections: [string, GroceryItem[]][] = [
    ['Left on this month’s list', due],
    ...groups.map((g): [string, GroceryItem[]] => [g.name, rest.filter((i) => i.group_id === g.id)]),
    ['No group', rest.filter((i) => i.group_id === null || !known.has(i.group_id))],
  ];

  const add = (name: string) => {
    onToggle(name);
    setQ('');
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Enter') return;
    e.preventDefault(); // adds the item, doesn't save the form
    if (!text) return;
    const name = exact || !hits.length ? text : hits[0].name;
    if (added.has(name.toLowerCase())) setQ('');
    else add(name);
  };

  return (
    <div className="groc-pick">
      <input
        className="inp"
        type="search"
        autoComplete="off"
        maxLength={80}
        placeholder={active.length ? 'Search, or type a new item' : 'Type an item, e.g. Milk'}
        aria-label="Search or add an item"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={onKey}
      />
      {text && !exact && (
        <button type="button" className="groc-chip new" onClick={() => add(text)}>
          <Icon name="plus" size={13} /> Add “{text}” as a new item
        </button>
      )}
      {hits.length > 0 && (
        <div className="groc-pick-list">
          {sections.map(([label, list]) => list.length > 0 && (
            <div key={label} role="group" aria-label={label}>
              <div className="groc-pick-label">{label}</div>
              <div className="groc-chips">
                {list.map((i) => <Chip key={i.id} name={i.name} extra={left.get(i.id)} on={added.has(i.name.toLowerCase())} onClick={() => add(i.name)} />)}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
