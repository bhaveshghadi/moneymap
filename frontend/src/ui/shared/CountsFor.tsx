'use client';

/** 'YYYY-MM-01' of the month `n` months after the date's month. */
export function shiftMonth(iso: string, n: number): string {
  const [y, m] = iso.split('-').map(Number);
  const i = y * 12 + (m - 1) + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}-01`;
}

function monthName(iso: string): string {
  const [y, m] = iso.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
}

export function isDate(iso: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(iso);
}

/** The month the reports count a transaction in, as months from the date's own month (0 = the same). */
export function CountsFor({ id, date, shift, onChange }: { id: string; date: string; shift: number; onChange: (n: number) => void }) {
  if (!isDate(date)) return null;
  return (
    <div className="field">
      <label htmlFor={id}>
        Counts for <span className="muted" style={{ fontWeight: 400 }}>(month in reports)</span>
      </label>
      <select id={id} className="inp" value={shift} onChange={(e) => onChange(Number(e.target.value))}>
        {[...new Set([-1, 0, 1, shift])].sort((a, b) => a - b).map((n) => (
          <option key={n} value={n}>
            {n === 0 ? 'Same month' : n === 1 ? 'Next month' : n === -1 ? 'Previous month' : 'Another month'} ({monthName(shiftMonth(date, n))})
          </option>
        ))}
      </select>
      {shift !== 0 && (
        <div className="hint">
          Overview, Budgets and Analysis count it in {monthName(shiftMonth(date, shift))}. Balances still use the date.
        </div>
      )}
    </div>
  );
}
