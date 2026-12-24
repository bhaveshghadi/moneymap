'use client';
import { useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import { useApi } from '../contexts/ShellCtx';
import { Button } from '../primitives/Button';
import { SectionCard } from '../primitives/SectionCard';

type Step = 'idle' | 'password' | 'scan' | 'codes' | 'off' | 'renew';

/** Settings → Two-step sign-in: a code from an authenticator app after the password. */
export function TwoStepCard() {
  const status = useApi<{ on: boolean; recovery_left: number }>('/auth/two-step');
  const [step, setStep] = useState<Step>('idle');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [setup, setSetup] = useState<{ secret: string; uri: string; qr: string } | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const on = status.data?.on ?? false;

  const go = (s: Step) => {
    setStep(s);
    setPassword('');
    setCode('');
    setError(null);
    if (s === 'idle') {
      setSetup(null);
      setCodes([]);
      setCopied(false);
      status.reload();
    }
  };
  const run = async (e: FormEvent, fn: () => Promise<void>) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const post = <T,>(path: string, body: unknown) => api<T>(`/auth/two-step/${path}`, { method: 'POST', body });
  const showCodes = (r: { recovery_codes: string[] }) => {
    go('codes');
    setCodes(r.recovery_codes);
  };

  const passwordField = (
    <div className="field">
      <label htmlFor="ts-pw">Your password</label>
      <input id="ts-pw" type="password" className="inp" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
    </div>
  );
  const codeField = (label: string) => (
    <div className="field">
      <label htmlFor="ts-code">{label}</label>
      <input id="ts-code" className="inp" autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} maxLength={32} value={code} onChange={(e) => setCode(e.target.value)} required />
    </div>
  );
  const buttons = (label: string, danger = false) => (
    <div style={{ display: 'flex', gap: 8 }}>
      <Button variant="primary" type="submit" className={danger ? 'btn-danger' : ''} disabled={busy}>{busy ? 'Please wait…' : label}</Button>
      <Button variant="secondary" onClick={() => go('idle')}>Cancel</Button>
    </div>
  );

  return (
    <SectionCard title="Two-step sign-in" pad>
      {(error || status.error) && <div className="form-error" role="alert" style={{ marginBottom: 14 }}>{error ?? status.error}</div>}
      {step === 'idle' && (
        <>
          <p style={{ margin: '0 0 14px', fontSize: 14, lineHeight: 1.55 }}>
            {on
              ? `On. Signing in needs your password and a code from your authenticator app. ${status.data?.recovery_left ?? 0} recovery codes left.`
              : 'Off. Turn it on so that your password alone isn’t enough to sign in — worth doing if MoneyMap can be opened from the internet.'}
          </p>
          {status.data && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {on ? (
                <>
                  <Button variant="secondary" onClick={() => go('renew')}>New recovery codes</Button>
                  <Button variant="ghost" onClick={() => go('off')}>Turn off</Button>
                </>
              ) : (
                <Button variant="primary" icon="shield-check" onClick={() => go('password')}>Turn on</Button>
              )}
            </div>
          )}
        </>
      )}
      {step === 'password' && (
        <form onSubmit={(e) => run(e, async () => { const s = await post<NonNullable<typeof setup>>('start', { password }); go('scan'); setSetup(s); })}>
          {passwordField}
          {buttons('Continue')}
        </form>
      )}
      {step === 'scan' && setup && (
        <form onSubmit={(e) => run(e, async () => showCodes(await post('confirm', { code })))}>
          <p style={{ margin: '0 0 12px', fontSize: 14, lineHeight: 1.55 }}>
            Scan this with your phone&apos;s camera or authenticator app. On iPhone it is saved in the Passwords app.
          </p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={setup.qr} alt="QR code for your authenticator app" style={{ width: 190, height: 190, borderRadius: 10, border: '1px solid var(--border)', display: 'block' }} />
          <p style={{ fontSize: 13, margin: '12px 0' }}>
            On this phone? <a href={setup.uri} style={{ color: 'var(--brand)', fontWeight: 600 }}>Open the authenticator app</a>, or type this key:{' '}
            <span className="t-mono" style={{ overflowWrap: 'anywhere' }}>{setup.secret.match(/.{1,4}/g)?.join(' ')}</span>
          </p>
          {codeField('Then enter the 6-digit code it shows')}
          {buttons('Turn on')}
          <div className="muted" style={{ marginTop: 10, fontSize: 12.5 }}>Your other devices are signed out.</div>
        </form>
      )}
      {step === 'codes' && (
        <>
          <p style={{ margin: '0 0 12px', fontSize: 14, lineHeight: 1.55 }}>
            <b>Save these recovery codes now.</b> Each one signs you in once if you lose your phone. They aren&apos;t shown again.
          </p>
          <div className="recovery-codes t-mono">{codes.map((c) => <span key={c}>{c}</span>)}</div>
          <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
            <Button variant="secondary" icon="copy" onClick={() => navigator.clipboard?.writeText(codes.join('\n')).then(() => setCopied(true), () => setError('Could not copy — write them down instead.'))}>
              {copied ? 'Copied' : 'Copy'}
            </Button>
            <Button variant="primary" onClick={() => go('idle')}>I&apos;ve saved them</Button>
          </div>
        </>
      )}
      {(step === 'off' || step === 'renew') && (
        <form
          onSubmit={(e) =>
            run(e, async () => {
              if (step === 'off') {
                await post('off', { password, code });
                go('idle');
              } else showCodes(await post('recovery-codes', { password, code }));
            })
          }
        >
          {passwordField}
          {codeField('Code from your app, or a recovery code')}
          {buttons(step === 'off' ? 'Turn off' : 'Make new codes', step === 'off')}
        </form>
      )}
    </SectionCard>
  );
}
