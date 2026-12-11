'use client';
import { useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import type { Account, BudgetMonth, Category, Tag } from '../lib/types';
import { Button } from '../primitives/Button';
import { Dialog, useDialogClose } from '../primitives/Dialog';
import { DrawerHead } from './DrawerHead';
import { CategoryOptions } from './CategoryOptions';

interface BulkResult {
  changed: number;
  skipped: { id: number; description: string; reason: string }[];
}

const KEEP = '__keep';
const CLEAR = '__clear';

/** "3 changed · 1 skipped (a transfer has no category)" */
export function bulkSummary(r: BulkResult): string {
  const why = [...new Set(r.skipped.map((s) => s.reason))].join('; ');
  return `${r.changed} changed${r.skipped.length ? ` · ${r.skipped.length} skipped (${why})` : ''}`;
}

type Props = {
  ids: number[];
  accounts: Account[];
  categories: Category[];
  budgets: BudgetMonth['budgets'];
  tags: Tag[];
  onClose: () => void;
  onDone: (message: string) => void;
};

/** Edit many selected transactions at once: only what you change is changed. */
export function BulkEditDialog(props: Props) {
  return (
    <Dialog onClose={props.onClose} label="Edit selected transactions" width={480}>
      <Body {...props} />
    </Dialog>
  );
}

function Body({ ids, accounts, categories, budgets, tags, onDone }: Props) {
  const close = useDialogClose();
  const [category, setCategory] = useState(KEEP);
  const [budget, setBudget] = useState(KEEP);
  const [addTags, setAddTags] = useState('');
  const [removeTags, setRemoveTags] = useState('');
  const [transfer, setTransfer] = useState(KEEP);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const split = (v: string) => v.split(',').map((x) => x.trim()).filter(Boolean);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const body: Record<string, unknown> = { ids };
    if (transfer !== KEEP) body.transfer_account_id = Number(transfer);
    else {
      if (category !== KEEP) body.category_id = category === CLEAR ? null : Number(category);
      if (budget !== KEEP) body.budget_id = budget === CLEAR ? null : Number(budget);
    }
    if (addTags.trim()) body.add_tags = split(addTags);
    if (removeTags.trim()) body.remove_tags = split(removeTags);
    if (Object.keys(body).length === 1) return setError('Choose something to change.');
    setSaving(true);
    setError(null);
    try {
      const r = await api<BulkResult>('/transactions/bulk', { method: 'POST', body });
      onDone(bulkSummary(r));
      close();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  };

  const asTransfer = transfer !== KEEP;
  return (
    <form onSubmit={submit} style={{ display: 'contents' }}>
      <DrawerHead title={`Edit ${ids.length} transaction${ids.length === 1 ? '' : 's'}`} sub="Only what you change here is changed" />
      <div className="drawer-body">
        {error && <div className="form-error" role="alert">{error}</div>}
        <div className="field">
          <label htmlFor="be-cat">Category</label>
          <select id="be-cat" className="inp" value={category} onChange={(e) => setCategory(e.target.value)} disabled={asTransfer}>
            <option value={KEEP}>Don&apos;t change</option>
            <option value={CLEAR}>No category</option>
            <CategoryOptions categories={categories} />
          </select>
          <div className="hint">Expense categories go on spending, income categories on income; others are skipped.</div>
        </div>
        <div className="field">
          <label htmlFor="be-budget">Budget</label>
          <select id="be-budget" className="inp" value={budget} onChange={(e) => setBudget(e.target.value)} disabled={asTransfer}>
            <option value={KEEP}>Don&apos;t change</option>
            <option value={CLEAR}>No budget</option>
            {budgets.filter((b) => b.active).map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
        </div>
        <div className="row2">
          <div className="field">
            <label htmlFor="be-add">Add tags</label>
            <input id="be-add" className="inp" list="be-tags" value={addTags} onChange={(e) => setAddTags(e.target.value)} placeholder="e.g. trip, goa" />
          </div>
          <div className="field">
            <label htmlFor="be-rm">Remove tags</label>
            <input id="be-rm" className="inp" list="be-tags" value={removeTags} onChange={(e) => setRemoveTags(e.target.value)} placeholder="e.g. old" />
          </div>
          <datalist id="be-tags">
            {tags.map((t) => <option key={t.id} value={t.name} />)}
          </datalist>
        </div>
        <div className="field">
          <label htmlFor="be-transfer">Make them transfers</label>
          <select id="be-transfer" className="inp" value={transfer} onChange={(e) => setTransfer(e.target.value)}>
            <option value={KEEP}>No — keep them as they are</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>To / from {a.name}</option>
            ))}
          </select>
          <div className="hint">
            For money moved between your own accounts, e.g. card bill payments: spending becomes a transfer <i>to</i> this account, income a
            transfer <i>from</i> it. Their category and budget are cleared. Loan EMIs are skipped.
          </div>
        </div>
      </div>
      <div className="drawer-foot">
        <span className="spacer" />
        <Button variant="secondary" onClick={close}>Cancel</Button>
        <Button variant="primary" type="submit" disabled={saving}>{saving ? 'Saving…' : `Apply to ${ids.length}`}</Button>
      </div>
    </form>
  );
}
