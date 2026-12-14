'use client';
import { createContext, useContext, useState, type ReactNode } from 'react';

interface MaskCtxValue {
  masked: boolean;
  setMasked: (next: boolean | ((prev: boolean) => boolean)) => void;
}

const MaskCtx = createContext<MaskCtxValue>({ masked: true, setMasked: () => {} });

export function MaskProvider({ children }: { children: ReactNode }) {
  const [masked, setMaskedState] = useState(true);
  const setMasked: MaskCtxValue['setMasked'] = (next) => {
    setMaskedState((prev) => (typeof next === 'function' ? (next as (p: boolean) => boolean)(prev) : next));
  };
  return <MaskCtx.Provider value={{ masked, setMasked }}>{children}</MaskCtx.Provider>;
}

export function useMask(): MaskCtxValue {
  return useContext(MaskCtx);
}

/** The eye toggle hides amounts only inside these areas: Overview and account balances. Elsewhere (imports,
 *  Inbox, statements, forms) amounts stay visible, since you need them to check what you record. */
const AreaCtx = createContext(false);

export function MaskArea({ children }: { children: ReactNode }) {
  return <AreaCtx.Provider value>{children}</AreaCtx.Provider>;
}

/** Whether amounts are hidden here. `hideable` overrides the area (a balance shown outside it). */
export function useHidden(hideable?: boolean): boolean {
  const { masked } = useContext(MaskCtx);
  const area = useContext(AreaCtx);
  return masked && (hideable ?? area);
}
