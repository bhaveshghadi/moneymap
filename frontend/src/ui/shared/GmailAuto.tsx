'use client';
import { useMemo, useState } from 'react';
import { api } from '../lib/api';
import { useApi } from '../contexts/ShellCtx';
import type { GmailAuto, GmailProvider } from '../lib/types';
import { Button } from '../primitives/Button';
import { Icon } from '../primitives/Icon';

/** Server times here are the server's local time (no time zone). */
export const autoWhen = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'never';

/** Part of the Gmail card: check for new bank emails every few minutes, into the Inbox. */
export function GmailAutoSection() {
  const loaded = useApi<GmailAuto>('/gmail/auto');
  const [latest, setLatest] = useState<GmailAuto | null>(null); // the answer to the last save / check
  const a = latest ?? loaded.data;
  const providers = useApi<GmailProvider[]>('/gmail/providers');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [customText, setCustomText] = useState<string | null>(null); // being edited; null = as saved

  // one entry per bank / card issuer that has alert or statement searches
  const banks = useMemo(() => {
    const seen = new Map<string, string>();
    for (const p of providers.data ?? []) if (!seen.has(p.provider_id)) seen.set(p.provider_id, p.name.replace(/ · .*$/, ''));
    return [...seen].map(([id, name]) => ({ id, name })).sort((x, y) => x.name.localeCompare(y.name));
  }, [providers.data]);

  if (!a) return null;

  const save = async (patch: Partial<GmailAuto>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      const body = { on: a.on, every: a.every, alerts: a.alerts, statements: a.statements, providers: a.providers, all_providers: a.all_providers, custom: a.custom, ...patch };
      setLatest(await api<GmailAuto>('/gmail/auto', { method: 'PUT', body }));
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const savedCustom = a.custom.join('\n');
  const saveCustom = async () => {
    if (customText === null) return;
    if (await save({ custom: customText.split('\n') })) setCustomText(null);
  };
  const checkNow = async () => {
    setBusy(true);
    setError(null);
    try {
      setLatest(await api<GmailAuto>('/gmail/auto/check', { method: 'POST' }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const isChosen = (id: string) => a.all_providers || a.providers.includes(id);
  const chosenCount = banks.filter((b) => isChosen(b.id)).length;
  const toggleBank = (id: string, on: boolean) => {
    const now = banks.map((b) => b.id).filter(isChosen);
    const next = on ? [...now, id] : now.filter((x) => x !== id);
    save(next.length === banks.length ? { all_providers: true, providers: [] } : { all_providers: false, providers: next });
  };

  return (
    <div className="gm-auto" style={{ borderTop: '1px solid var(--border)', marginTop: 16, paddingTop: 14 }}>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14, fontWeight: 600 }}>
        <input type="checkbox" checked={a.on} disabled={busy} onChange={(e) => save({ on: e.target.checked })} />
        Check for new emails automatically
      </label>
      <p className="muted" style={{ fontSize: 12.5, margin: '4px 0 10px 24px' }}>
        New bank emails go into the Inbox by themselves. You still check and record each one there.
      </p>
      {error && <div className="form-error" role="alert">{error}</div>}

      {a.on && (
        <div style={{ marginLeft: 24, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center', fontSize: 13.5 }}>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              Every
              <select className="inp" style={{ width: 'auto' }} value={a.every} disabled={busy} onChange={(e) => save({ every: Number(e.target.value) as 5 | 15 | 30 })}>
                <option value={5}>5 minutes</option>
                <option value={15}>15 minutes</option>
                <option value={30}>30 minutes</option>
              </select>
            </label>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input type="checkbox" checked={a.alerts} disabled={busy} onChange={(e) => save({ alerts: e.target.checked })} />
              Transaction alerts
            </label>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input type="checkbox" checked={a.statements} disabled={busy} onChange={(e) => save({ statements: e.target.checked })} />
              Statements (PDF)
            </label>
          </div>

          {banks.length > 0 && (
            <details>
              <summary style={{ cursor: 'pointer', fontSize: 13.5 }}>
                Banks and cards: {a.all_providers ? 'all' : chosenCount === 0 ? 'none' : `${chosenCount} chosen`}
              </summary>
              <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                <Button variant="ghost" size="sm" disabled={busy || a.all_providers} onClick={() => save({ all_providers: true, providers: [] })}>Tick all</Button>
                <Button variant="ghost" size="sm" disabled={busy || chosenCount === 0} onClick={() => save({ all_providers: false, providers: [] })}>Untick all</Button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: '4px 12px', marginTop: 8, fontSize: 13 }}>
                {banks.map((b) => (
                  <label key={b.id} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <input type="checkbox" disabled={busy} checked={isChosen(b.id)} onChange={(e) => toggleBank(b.id, e.target.checked)} />
                    {b.name}
                  </label>
                ))}
              </div>
            </details>
          )}

          <details open={a.custom.length > 0 || undefined}>
            <summary style={{ cursor: 'pointer', fontSize: 13.5 }}>
              Your own searches: {a.custom.length ? a.custom.length : 'none'}
            </summary>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
              <label htmlFor="gm-auto-custom" className="muted" style={{ fontSize: 12.5 }}>
                One Gmail search per line, the same as in Gmail&apos;s search box. Leave dates out: each check adds them.
              </label>
              <textarea
                id="gm-auto-custom"
                className="inp t-mono"
                style={{ fontSize: 12.5, minHeight: 70 }}
                value={customText ?? savedCustom}
                onChange={(e) => setCustomText(e.target.value)}
                placeholder={'from:swiggy.in subject:order\nfrom:alerts@mybank.com debited'}
              />
              {customText !== null && customText !== savedCustom && (
                <div style={{ display: 'flex', gap: 8 }}>
                  <Button variant="secondary" size="sm" onClick={saveCustom} disabled={busy}>Save searches</Button>
                  <Button variant="ghost" size="sm" onClick={() => setCustomText(null)} disabled={busy}>Cancel</Button>
                </div>
              )}
            </div>
          </details>

          {banks.length > 0 && chosenCount === 0 && (
            <div className="note warn" style={{ margin: 0 }}>
              <Icon name="triangle-alert" size={15} />
              <span>
                {a.custom.length
                  ? 'No bank or card is ticked, so only your own searches are checked.'
                  : <>No bank or card is ticked, so the automatic check won&apos;t look for any emails.</>}
              </span>
            </div>
          )}
          {a.last_error ? (
            <div className="note warn" style={{ margin: 0 }}>
              <Icon name="triangle-alert" size={15} />
              <span>Last check failed ({autoWhen(a.last_check_at)}): {a.last_error}</span>
            </div>
          ) : (
            <div className="muted" style={{ fontSize: 12.5 }}>
              Last checked: {autoWhen(a.last_check_at)}
              {a.last_check_at && ` · ${a.last_new} new`}
              {a.next_check_at && ` · next about ${autoWhen(a.next_check_at)}`}
            </div>
          )}
          <div>
            <Button variant="secondary" size="sm" icon="refresh-cw" onClick={checkNow} disabled={busy}>
              {busy ? 'Checking…' : 'Check now'}
            </Button>
          </div>
          <div className="hint">
            If your Google app is still in <i>Testing</i>, Google ends the sign-in after 7 days and checks stop until you connect again.
            Set it to <i>In production</i> under <i>OAuth consent screen</i> (no verification needed for your own use).
          </div>
        </div>
      )}
    </div>
  );
}
