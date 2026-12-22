'use client';
import { useState } from 'react';
import { api } from '../lib/api';
import { useShell } from '../contexts/ShellCtx';
import type { StatementSummary } from '../lib/types';
import { Button } from '../primitives/Button';
import { CategoryGlyph } from '../primitives/CategoryGlyph';
import { Dialog, useDialogClose } from '../primitives/Dialog';
import { DrawerHead } from './DrawerHead';

/** Remove a statement: on its own, or together with the transactions it added (undo the import). */
export function RemoveStatement({ st, onClose, onRemoved }: { st: StatementSummary; onClose: () => void; onRemoved?: () => void }) {
  return (
    <Dialog onClose={onClose} label="Remove statement" width={480}>
      <Body st={st} onRemoved={onRemoved} />
    </Dialog>
  );
}

function Body({ st, onRemoved }: { st: StatementSummary; onRemoved?: () => void }) {
  const close = useDialogClose();
  const { bump } = useShell();
  const [undo, setUndo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = st.made_transactions;
  const txns = `${n} transaction${n === 1 ? '' : 's'}`;
  const choices = [
    {
      value: false,
      label: 'Only the statement',
      hint: `Your ${txns} and balances stay as they are.${st.doc_type === 'card_statement' ? ' The card’s total due, minimum and due date from this statement are worked out by MoneyMap instead.' : ''}`,
    },
    {
      value: true,
      label: `The statement and its ${txns}`,
      hint: 'Undoes the import: balances go back, and changes you made to those transactions are lost. This can’t be undone.',
    },
  ];

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/statements/${st.id}${undo ? '?transactions=true' : ''}`, { method: 'DELETE' });
      bump();
      close();
      onRemoved?.();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <>
      <DrawerHead title="Remove statement" sub={st.filename} lead={<CategoryGlyph icon="trash-2" color="red" size={42} />} />
      <div className="drawer-body">
        {error && <div className="form-error" role="alert">{error}</div>}
        {n > 0 ? (
          <div className="field">
            <label>What to remove</label>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {choices.map((c) => (
                <label key={String(c.value)} className={`ls-event ${undo === c.value ? 'on' : ''}`} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer' }}>
                  <input type="radio" name="remove-what" checked={undo === c.value} onChange={() => setUndo(c.value)} style={{ marginTop: 3 }} />
                  <span>
                    <b>{c.label}</b>
                    <div className="muted" style={{ fontSize: 12.5 }}>{c.hint}</div>
                  </span>
                </label>
              ))}
            </div>
          </div>
        ) : (
          <p style={{ marginTop: 0 }}>It added no transactions that are still there, so nothing else changes.</p>
        )}
        {undo && st.linked_transactions > 0 && (
          <div className="hint">
            {st.linked_transactions} card payment{st.linked_transactions === 1 ? '' : 's'} you had recorded before this import {st.linked_transactions === 1 ? 'is' : 'are'} kept.
          </div>
        )}
        <div className="hint">
          {st.upload_path ? 'The uploaded PDF is deleted from MoneyMap too; you can upload it again.' : 'The email and its PDF stay in the Inbox, so you can import it again.'}
        </div>
      </div>
      <div className="drawer-foot">
        <span className="spacer" />
        <Button variant="secondary" onClick={close}>Cancel</Button>
        <Button variant="primary" className="btn-danger" icon="trash-2" onClick={remove} disabled={busy}>
          {busy ? 'Removing…' : undo ? `Remove with ${txns}` : 'Remove statement'}
        </Button>
      </div>
    </>
  );
}
