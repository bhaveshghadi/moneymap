'use client';
import { createContext, useContext, useState, type ReactNode } from 'react';
import type { Txn } from '../lib/types';
import { TxnDrawer } from '../shared/TxnDrawer';
import { QuickAdd } from '../shared/QuickAdd';
import { TxnForm, type TxnDefaults } from '../shared/TxnForm';

interface TxnCtxValue {
  /** Open the read-only detail drawer. */
  openTxn: (t: Txn) => void;
  /** Add a transaction with the short form (optionally prefilled); "More details" opens the full one. */
  quickAdd: (defaults?: TxnDefaults) => void;
  /** Edit a transaction, in the same short form. */
  editTxn: (t: Txn) => void;
}

const TxnCtx = createContext<TxnCtxValue>({ openTxn: () => {}, quickAdd: () => {}, editTxn: () => {} });

/** One place that owns the
 * transaction detail drawer and the add/edit form. */
export function TxnProvider({ children }: { children: ReactNode }) {
  const [viewing, setViewing] = useState<Txn | null>(null);
  const [editing, setEditing] = useState<{ txn?: Txn; defaults?: TxnDefaults; key: number } | null>(null);

  const [quick, setQuick] = useState<{ txn?: Txn; defaults?: TxnDefaults } | null>(null);

  const value: TxnCtxValue = {
    openTxn: (t) => setViewing(t),
    quickAdd: (defaults) => setQuick({ defaults }),
    editTxn: (t) => {
      setViewing(null);
      setQuick({ txn: t });
    },
  };

  return (
    <TxnCtx.Provider value={value}>
      {children}
      {viewing && <TxnDrawer txn={viewing} onClose={() => setViewing(null)} onEdit={() => value.editTxn(viewing)} />}
      {quick && (
        <QuickAdd
          txn={quick.txn}
          defaults={quick.defaults}
          onClose={() => setQuick(null)}
          onMore={(d) => {
            setQuick(null);
            setEditing({ txn: quick.txn, defaults: d, key: Date.now() });
          }}
        />
      )}
      {editing && (
        <TxnForm key={editing.key} txn={editing.txn} defaults={editing.defaults} onClose={() => setEditing(null)} />
      )}
    </TxnCtx.Provider>
  );
}

export function useTxn(): TxnCtxValue {
  return useContext(TxnCtx);
}
