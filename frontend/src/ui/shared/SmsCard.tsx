'use client';
import { useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import { useApi } from '../contexts/ShellCtx';
import type { SmsKey } from '../lib/types';
import { Button } from '../primitives/Button';
import { Icon } from '../primitives/Icon';
import { SectionCard } from '../primitives/SectionCard';

const when = (iso: string | null) =>
  iso ? new Date(iso.endsWith('Z') ? iso : `${iso}Z`).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'never';

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* the field can still be selected by hand */
    }
  };
  return (
    <div className="field" style={{ marginBottom: 10 }}>
      <label>{label}</label>
      <div style={{ display: 'flex', gap: 6 }}>
        <input className="inp t-mono" style={{ fontSize: 12.5 }} readOnly value={value} onFocus={(e) => e.target.select()} aria-label={label} />
        <Button variant="secondary" size="sm" icon={copied ? 'check' : 'copy'} onClick={copy}>
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
    </div>
  );
}

/** Settings: keys a phone uses to send bank SMS to the Inbox, and how to set up the iPhone Shortcut. */
export function SmsCard() {
  const keys = useApi<SmsKey[]>('/sms/keys');
  const [name, setName] = useState('iPhone');
  const [made, setMade] = useState<{ name: string; key: string } | null>(null);
  const [confirm, setConfirm] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const address = typeof window === 'undefined' ? '/api/sms' : `${window.location.origin}/api/sms`;
  // Opened as localhost on the server itself: the phone can't use that address.
  const local = typeof window !== 'undefined' && /^(localhost|127\.|\[::1\])/.test(window.location.hostname);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const k = await api<SmsKey & { key: string }>('/sms/keys', { method: 'POST', body: { name: name.trim() } });
      setMade({ name: k.name, key: k.key });
      keys.reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: number) => {
    if (confirm !== id) return setConfirm(id);
    setBusy(true);
    try {
      await api(`/sms/keys/${id}`, { method: 'DELETE' });
      setConfirm(null);
      keys.reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const list = keys.data ?? [];

  return (
    <SectionCard title="Bank SMS from your phone" pad>
      <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
        Your phone sends each bank SMS to MoneyMap and it lands in the <b>Inbox</b>, read and ready to check — nothing is saved by
        itself. OTP and verification messages are thrown away, never stored.
      </p>

      {made ? (
        <div className="note info" style={{ display: 'block', marginBottom: 14 }}>
          <div style={{ fontWeight: 600, marginBottom: 8 }}>
            <Icon name="key-round" size={15} /> Key for “{made.name}” — copy it now, it won&apos;t be shown again
          </div>
          <CopyField label="Address (URL)" value={address} />
          {local && (
            <div className="note warn" style={{ marginBottom: 10, fontSize: 12.5 }}>
              <Icon name="triangle-alert" size={15} />
              <span>
                This is the server&apos;s own name, which your phone can&apos;t reach. On the phone use the server&apos;s network address instead,
                e.g. <code>http://192.168.x.x:{window.location.port || '80'}/api/sms</code> (open MoneyMap with that address to see it here).
              </span>
            </div>
          )}
          <CopyField label="Authorization header value" value={`Bearer ${made.key}`} />
          <Button variant="primary" size="sm" icon="check" onClick={() => setMade(null)}>
            I&apos;ve copied it
          </Button>
        </div>
      ) : (
        <form onSubmit={create} style={{ display: 'flex', gap: 8, alignItems: 'flex-end', marginBottom: 14, flexWrap: 'wrap' }}>
          <div className="field" style={{ margin: 0, flex: '1 1 180px' }}>
            <label htmlFor="sms-key-name">Phone name</label>
            <input id="sms-key-name" className="inp" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required placeholder="e.g. iPhone" />
          </div>
          <Button variant="primary" icon="key-round" type="submit" disabled={busy || !name.trim()}>
            Create key
          </Button>
        </form>
      )}
      {error && <div className="form-error" role="alert">{error}</div>}

      {list.length > 0 && (
        <div style={{ marginBottom: 14 }}>
          {list.map((k) => (
            <div key={k.id} className="kv" style={{ alignItems: 'center' }}>
              <span className="k">
                <b style={{ color: 'var(--fg-1)' }}>{k.name}</b> <span className="t-mono">···{k.hint}</span>
                <div className="muted" style={{ fontSize: 12 }}>Last used: {when(k.last_used_at)}</div>
              </span>
              <span className="v">
                <Button variant={confirm === k.id ? 'secondary' : 'ghost'} size="sm" icon="trash-2" onClick={() => remove(k.id)} disabled={busy}>
                  {confirm === k.id ? 'Remove — sure?' : 'Remove'}
                </Button>
              </span>
            </div>
          ))}
        </div>
      )}

      <details>
        <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: 13.5 }}>Set up on iPhone (Shortcuts app)</summary>
        <ol style={{ fontSize: 13, lineHeight: 1.55, paddingLeft: 20, margin: '10px 0 0' }}>
          <li>Create a key above and keep the two values it shows.</li>
          <li>
            Open <b>Shortcuts</b> → <b>Automation</b> → <b>+</b> → <b>Message</b>. Under <b>Message Contains</b> type <code>Rs</code> (make a second
            automation with <code>INR</code> if your bank writes that).
          </li>
          <li>Choose <b>Run Immediately</b> (iOS 17 or later), then <b>Next</b> → <b>New Blank Automation</b>.</li>
          <li>
            Add the action <b>Get Contents of URL</b> and paste the <b>Address</b>. Tap the arrow to show more: <b>Method</b> POST;
            under <b>Headers</b> add <code>Authorization</code> with the <b>Authorization header value</b>.
          </li>
          <li>
            <b>Request Body</b> JSON: tap <b>Add new field</b> → <b>Text</b>, key <code>text</code>, value <i>Shortcut Input</i> (pick it from the
            bar above the keyboard; on some iOS versions it&apos;s called <i>Message</i>). Leave it as it is. Tap <b>Done</b>.
          </li>
          <li>Send yourself a test: the next bank SMS should appear in the Inbox within seconds, and “Last used” updates here.</li>
        </ol>
        <div className="note warn" style={{ marginTop: 10, fontSize: 12.5 }}>
          <Icon name="wifi" size={15} />
          <span>
            The phone must be able to reach this server. At home on Wi-Fi it can; away from home it needs a VPN such as Tailscale or your
            reverse proxy — otherwise SMS that arrive outside are missed (your bank statements still cover them).
          </span>
        </div>
      </details>
    </SectionCard>
  );
}
