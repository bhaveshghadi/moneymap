'use client';
import { useHidden } from '../contexts/MaskCtx';
import { rs } from '../lib/format';
import { Money } from '../primitives/Money';

export const DONUT_TOP = 5; // slices with their own colour; the rest is folded into "Other"

export interface DonutSlice {
  label: string;
  amount: number;
  color: string;
  onClick?: () => void;
}

/** A ring of parts with the total in the middle. Needs `.spend` or `.ov` around it for the colours. */
export function Donut({ slices, total, label }: { slices: DonutSlice[]; total: number; label: string }) {
  const masked = useHidden();
  const money = (n: number) => (masked ? 'hidden' : '₹' + Math.round(rs(n)).toLocaleString('en-IN'));
  const r = 70;
  const sw = 22;
  const circ = 2 * Math.PI * r;
  const starts = slices.map((_, i) => slices.slice(0, i).reduce((s, x) => s + x.amount, 0));
  return (
    <div className="spend-donut">
      <svg viewBox="0 0 180 180" width="180" height="180" role="img" aria-label={`${label}, total ${money(total)}`}>
        <circle cx="90" cy="90" r={r} fill="none" stroke="var(--bg-subtle)" strokeWidth={sw} />
        {total > 0 &&
          slices.map((s, i) => {
            const len = (s.amount / total) * circ;
            const gap = slices.length > 1 ? Math.min(2, len / 2) : 0; // a 2px surface gap between slices
            return (
              <circle
                key={i}
                cx="90"
                cy="90"
                r={r}
                fill="none"
                stroke={s.color}
                strokeWidth={sw}
                strokeDasharray={`${Math.max(0, len - gap)} ${circ}`}
                strokeDashoffset={-(starts[i] / total) * circ}
                transform="rotate(-90 90 90)"
                className={s.onClick ? 'spend-slice' : undefined}
                onClick={s.onClick}
              >
                <title>{`${s.label}: ${money(s.amount)} (${((s.amount * 100) / total).toFixed(1)}%)`}</title>
              </circle>
            );
          })}
      </svg>
      <div className="spend-donut-mid">
        <Money amount={rs(total)} compact interactive={false} />
        <span className="muted">spent</span>
      </div>
    </div>
  );
}
