'use client';
import type { Category, Investment } from '../lib/types';
import { rs } from '../lib/format';
import { useApi } from '../contexts/ShellCtx';
import { Icon } from '../primitives/Icon';
import { Money } from '../primitives/Money';

/** What's back beyond the money lent, when this much comes back now (paise). */
export const extraOf = (inv: Investment, amount: number | null) => (inv.kind === 'lent' && amount ? Math.max(0, amount - Math.max(0, inv.still_out)) : 0);

/** Someone gives back more than you lent: how the amount is split, and what kind of income the extra is.
 * `value` null = not chosen (the server takes Gift, else Other Income). */
export function ExtraMoney({ inv, amount, value, onChange }: { inv: Investment; amount: number | null; value: string | null; onChange: (id: string) => void }) {
  const categories = useApi<Category[]>('/categories');
  const extra = extraOf(inv, amount);
  if (!extra || !amount) return null;
  const income = (categories.data ?? []).filter((c) => c.kind === 'income');
  const usual = ['gift', 'other income'].map((n) => income.find((c) => c.name.toLowerCase() === n)).find(Boolean);
  const own = amount - extra;
  return (
    <div className="note info" style={{ marginBottom: 14 }}>
      <Icon name="gift" size={15} />
      <div style={{ flex: 1, minWidth: 0 }}>
        {own > 0 && <><b><Money amount={rs(own)} interactive={false} /></b> is your own money back. </>}
        <b><Money amount={rs(extra)} interactive={false} /></b> is extra, counted as income.
        <label htmlFor="ex-cat" style={{ display: 'block', margin: '10px 0 4px', fontWeight: 600 }}>Count the extra as</label>
        <select id="ex-cat" className="inp" value={value ?? (usual ? String(usual.id) : '')} onChange={(e) => onChange(e.target.value)}>
          {!usual && <option value="">No category</option>}
          {income.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
    </div>
  );
}
