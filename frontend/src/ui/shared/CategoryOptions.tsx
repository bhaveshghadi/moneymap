'use client';
import type { Category, CategoryKind, CategoryRef } from '../lib/types';

const GROUPS: [CategoryKind, string][] = [
  ['expense', 'Expense'],
  ['income', 'Income'],
];

/** Which category type fits a transaction / statement row kind (none for transfers). */
export function kindFor(type: string | null | undefined): CategoryKind | undefined {
  if (type === 'withdrawal' || type === 'expense') return 'expense';
  if (type === 'deposit' || type === 'income') return 'income';
  return undefined;
}

const USED = 8;

/** The order for picking a transaction's category: every essential one, then the others you use most
 * (each by use), then the rest by name. */
export function categoryGroups(list: Category[]): { essential: Category[]; used: Category[]; rest: Category[] } {
  const byUse = [...list].sort((a, b) => b.transaction_count - a.transaction_count || a.name.localeCompare(b.name));
  const others = byUse.filter((c) => !c.essential);
  const used = others.filter((c) => c.transaction_count > 0).slice(0, USED);
  return { essential: byUse.filter((c) => c.essential), used, rest: others.filter((c) => !used.includes(c)).sort((a, b) => a.name.localeCompare(b.name)) };
}

/** <option>s of one type in that order; `keep` = the chosen one, also when it's of the other type. */
export function GroupedCategoryOptions({ categories, kind, keep }: { categories: Category[]; kind?: CategoryKind; keep?: string }) {
  const { essential, used, rest } = categoryGroups(categories.filter((c) => c.kind === kind || String(c.id) === keep));
  const groups: [string, Category[]][] = [['Essential', essential], ['Most used', used], [essential.length || used.length ? 'Others' : 'Categories', rest]];
  return groups.map(([label, list]) => list.length > 0 && (
    <optgroup key={label} label={label}>
      {list.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
    </optgroup>
  ));
}

/**
 * <option>s for a category <select>, grouped Expense / Income. With `kind`,
 * only that type is listed — plus the currently selected category (`keep`)
 * if it is of the other type, so an existing choice never disappears.
 * With `markEssential`, essential expense categories read "Rent · Essential".
 */
export function CategoryOptions({
  categories,
  kind,
  keep,
  markEssential = false,
}: {
  categories: CategoryRef[];
  kind?: CategoryKind;
  keep?: number | string | null;
  markEssential?: boolean;
}) {
  const keepId = keep === null || keep === undefined || keep === '' ? null : Number(keep);
  return (
    <>
      {GROUPS.map(([k, label]) => {
        const list = categories.filter((c) => c.kind === k && (!kind || k === kind || c.id === keepId));
        if (!list.length) return null;
        return (
          <optgroup key={k} label={label}>
            {list.map((c) => (
              <option key={c.id} value={c.id}>{c.name}{markEssential && c.essential ? ' · Essential' : ''}</option>
            ))}
          </optgroup>
        );
      })}
    </>
  );
}
