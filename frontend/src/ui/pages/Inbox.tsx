'use client';
import { Fragment, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { api, ApiError, qs, replaceQuery } from '../lib/api';
import { useApi, useShell } from '../contexts/ShellCtx';
import { useTxn } from '../contexts/TxnCtx';
import type { Account, GmailAuto, GmailFound, GmailProvider, GmailRun, GmailStatus, InboxAccount, InboxDetail, InboxItem, InboxPage as InboxPageT } from '../lib/types';
import { fmtDate, fmtForeign, rs, todayIso } from '../lib/format';
import { Button } from '../primitives/Button';
import { Money } from '../primitives/Money';
import { Tabs } from '../primitives/Tabs';
import { Skeleton } from '../primitives/Skeleton';
import { EmptyState } from '../primitives/EmptyState';
import { ErrorState } from '../primitives/ErrorState';
import { autoWhen } from '../shared/GmailAuto';
import { Icon } from '../primitives/Icon';
import { Dialog, useDialogClose } from '../primitives/Dialog';
import { DrawerHead } from '../shared/DrawerHead';
import { TxnRow } from '../shared/TxnRow';
import type { TxnDefaults } from '../shared/TxnForm';
import { PageHelp } from '../shared/PageHelp';

type Status = 'new' | 'handled' | 'ignored';
const PAGE = 50;
// v2: statements first; alert templates are optional and never remembered as pre-selected.
const SEL_KEY = 'moneymap.gmailTemplates.v2';
const CUSTOM_KEY = 'moneymap.gmailCustom';
const RECENT_KEY = 'moneymap.gmailCustomRecent'; // custom searches used before, newest first
const RECENT_MAX = 12;

/** "HDFC Bank <alerts@hdfcbank.net>" -> "HDFC Bank" (or the domain). */
export function senderName(from: string | null): string {
  if (!from) return 'Unknown sender';
  const m = /^\s*"?([^"<]+?)"?\s*<([^>]+)>/.exec(from);
  if (m) return m[1].trim();
  const at = from.split('@')[1];
  return at ? at.replace(/>$/, '') : from;
}

/** An item's heading: the email's subject, or an SMS's first words. */
function itemTitle(m: InboxItem): string {
  if (m.source === 'sms') return (m.snippet ?? '').slice(0, 90) || '(empty SMS)';
  return m.subject || '(no subject)';
}

function fmtWhen(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function fileSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function readLocal<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}
function writeLocal(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* convenience only */
  }
}

export function InboxPage() {
  const sp = useSearchParams();
  const pathname = usePathname();
  const gmail = useApi<GmailStatus>('/gmail/status');
  const auto = useApi<GmailAuto>('/gmail/auto');
  const [status, setStatus] = useState<Status>('new');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [openId, setOpenId] = useState<string | null>(null);
  const [fetching, setFetching] = useState(false);
  const [box, setBox] = useState(''); // only the emails from this Gmail account
  const [source, setSource] = useState(''); // '' both, 'email', 'sms'
  const [account, setAccount] = useState(''); // '' all, 'bank', 'card', 'none' or an account id
  const page = useApi<InboxPageT>(`/inbox${qs({ status, q: query, limit, mailbox_id: box || undefined, source: source || undefined, account: account || undefined })}`);
  const filtered = !!(query || box || source || account);
  const manyBoxes = (gmail.data?.mailboxes.length ?? 0) > 1;

  // /inbox?open=<id> (from a transaction's "Source email") — opened once per URL.
  const search = sp.toString();
  const [seenSearch, setSeenSearch] = useState<string | null>(null);
  if (search !== seenSearch) {
    setSeenSearch(search);
    const id = sp.get('open');
    if (id) setOpenId(id);
  }
  useEffect(() => {
    if (sp.get('open')) replaceQuery(pathname, '');
  }, [sp, pathname]);

  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(q.trim());
      setLimit(PAGE);
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const data = page.data;
  const counts = data?.counts ?? { new: 0, handled: 0, ignored: 0 };
  const notReady = gmail.data && !gmail.data.connected;

  return (
    <div className="content-wrap fade-in">
      <div className="page-head">
        <div>
          <h1>Inbox <PageHelp id="inbox" /></h1>
          <p>Statement emails fetched from Gmail, alerts, and bank SMS sent by your phone. Record transactions from them, or ignore them.</p>
        </div>
        <div className="actions" style={{ flexShrink: 0 }}>
          <Button variant="primary" icon="mail-search" onClick={() => setFetching(true)} disabled={!gmail.data?.connected}>
            Fetch from Gmail
          </Button>
        </div>
      </div>

      {notReady && (
        <div className="note info" style={{ marginBottom: 16 }}>
          <Icon name="info" size={15} />
          <span>
            Gmail isn&apos;t connected yet. <Link href="/settings"><b>Set it up in Settings</b></Link> — it takes a few minutes and access is read-only.
          </span>
        </div>
      )}

      {auto.data?.on && auto.data.last_error && (
        <div className="note warn" style={{ marginBottom: 16 }}>
          <Icon name="triangle-alert" size={15} />
          <span>
            The automatic Gmail check isn&apos;t working: {auto.data.last_error}{' '}
            <Link href="/settings"><b>Open Settings</b></Link>
          </span>
        </div>
      )}
      {auto.data?.on && !auto.data.last_error && auto.data.last_check_at && (
        <div className="muted" style={{ fontSize: 12.5, marginBottom: 10 }}>
          <Icon name="refresh-cw" size={12} /> Gmail is checked automatically every {auto.data.every} minutes · last checked {autoWhen(auto.data.last_check_at)}
        </div>
      )}

      <Tabs
        tabs={[
          { id: 'new', label: `To do (${counts.new})` },
          { id: 'handled', label: `Recorded (${counts.handled})` },
          { id: 'ignored', label: `Ignored (${counts.ignored})` },
        ]}
        active={status}
        onChange={(id) => {
          setStatus(id as Status);
          setLimit(PAGE);
        }}
        aria-label="Inbox status"
      />

      <div className="filters">
        <input className="inp grow" style={{ flex: '1 1 220px' }} placeholder="Filter by sender, subject or text…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter emails" />
        <select
          className="inp"
          style={{ width: 'auto' }}
          value={source}
          onChange={(e) => {
            setSource(e.target.value);
            setLimit(PAGE);
          }}
          aria-label="Source"
        >
          <option value="">Email and SMS</option>
          <option value="email">Email only</option>
          <option value="sms">SMS only</option>
        </select>
        <AccountFilter
          value={account}
          accounts={data?.accounts ?? []}
          none={data?.no_account ?? 0}
          onChange={(v) => {
            setAccount(v);
            setLimit(PAGE);
          }}
        />
        {manyBoxes && (
          <select
            className="inp"
            style={{ width: 'auto', minWidth: 180 }}
            value={box}
            onChange={(e) => {
              setBox(e.target.value);
              setLimit(PAGE);
            }}
            aria-label="Gmail account"
          >
            <option value="">All Gmail accounts</option>
            {gmail.data?.mailboxes.map((m) => <option key={m.id} value={m.id}>{m.email ?? `Account ${m.id}`}</option>)}
          </select>
        )}
      </div>

      <div className="card">
        <div className="card-list" style={{ paddingTop: 10 }}>
          {page.error ? (
            <ErrorState message={page.error} onRetry={page.reload} />
          ) : !data ? (
            <div className="stack" style={{ gap: 8, padding: '6px 0 10px' }}><Skeleton variant="row" count={5} /></div>
          ) : data.items.length === 0 ? (
            filtered ? (
              <EmptyState
                icon="search-x"
                title="Nothing matches these filters"
                action={{
                  label: 'Clear filters',
                  onClick: () => {
                    setQ('');
                    setQuery('');
                    setBox('');
                    setSource('');
                    setAccount('');
                  },
                }}
              />
            ) : status === 'new' ? (
              <EmptyState
                icon="inbox"
                title={counts.handled + counts.ignored > 0 ? 'All caught up' : 'No emails yet'}
                body={gmail.data?.connected ? 'Fetch bank, card and loan statements from Gmail to see them here.' : 'Connect Gmail in Settings, then fetch emails.'}
                action={gmail.data?.connected ? { label: 'Fetch from Gmail', onClick: () => setFetching(true) } : { label: 'Open Settings', href: '/settings' }}
              />
            ) : (
              <EmptyState icon="inbox" title={status === 'handled' ? 'Nothing recorded yet' : 'Nothing ignored'} />
            )
          ) : (
            <>
              {data.items.map((m) => (
                <EmailRow key={m.id} m={m} showBox={manyBoxes} onClick={() => setOpenId(m.id)} />
              ))}
              {data.items.length < data.total && (
                <div className="load-more">
                  <Button variant="secondary" size="sm" onClick={() => setLimit((l) => l + PAGE)} disabled={page.loading}>
                    {page.loading ? 'Loading…' : `Load more (${data.total - data.items.length} left)`}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {openId && <EmailDrawer id={openId} onClose={() => setOpenId(null)} />}
      {fetching && gmail.data && (
        <FetchDrawer
          status={gmail.data}
          onClose={() => {
            setFetching(false);
            page.reload(); // a fetch may still be finishing in the background
            gmail.reload();
          }}
        />
      )}
    </div>
  );
}

/** Bank accounts and cards the listed items are about, with how many each has. */
function AccountFilter({ value, accounts, none, onChange }: { value: string; accounts: InboxAccount[]; none: number; onChange: (v: string) => void }) {
  const banks = accounts.filter((a) => !a.card);
  const cards = accounts.filter((a) => a.card);
  const option = (a: InboxAccount) => <option key={a.id} value={a.id}>{a.name} ({a.count})</option>;
  return (
    <select className="inp" style={{ width: 'auto', maxWidth: 260 }} value={value} onChange={(e) => onChange(e.target.value)} aria-label="Account or card">
      <option value="">All accounts and cards</option>
      {(banks.length > 0 || value === 'bank') && (
        <optgroup label="Bank accounts">
          <option value="bank">All bank accounts</option>
          {banks.map(option)}
        </optgroup>
      )}
      {(cards.length > 0 || value === 'card') && (
        <optgroup label="Credit cards">
          <option value="card">All credit cards</option>
          {cards.map(option)}
        </optgroup>
      )}
      {(none > 0 || value === 'none') && <option value="none">No account found ({none})</option>}
    </select>
  );
}

function EmailRow({ m, showBox, onClick }: { m: InboxItem; showBox: boolean; onClick: () => void }) {
  return (
    <button type="button" className="txn click rowbtn" onClick={onClick}>
      <span className="ico" style={{ background: m.is_alert ? 'var(--indigo-50)' : 'var(--red-50)', color: m.is_alert ? 'var(--indigo-600)' : 'var(--red-500)' }}>
        <Icon name={m.source === 'sms' ? 'message-square' : m.is_alert ? 'bell-ring' : m.attachments.length ? 'file-text' : 'mail'} size={18} />
      </span>
      <div className="txn-mid">
        <div className="mer" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{itemTitle(m)}</div>
        <div className="cat" style={{ flexWrap: 'nowrap', overflow: 'hidden' }}>
          <span style={{ fontWeight: 600, color: 'var(--fg-2)', flexShrink: 0 }}>{m.source === 'sms' ? `SMS · ${m.from_addr ?? 'unknown sender'}` : senderName(m.from_addr)}</span>
          {m.accounts.length > 0 ? (
            <span style={{ minWidth: 0, flexShrink: m.source === 'sms' ? 1 : 0, maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>· {m.accounts.map((a) => a.name).join(' → ')}</span>
          ) : m.unmatched_last4 ? (
            <span style={{ flexShrink: 0 }} title="No single account or card of yours ends in these digits">· ••{m.unmatched_last4}</span>
          ) : null}
          {m.source !== 'sms' && <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>· {m.snippet}</span>}
        </div>
      </div>
      <div style={{ textAlign: 'right', flexShrink: 0, marginLeft: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
        <span className="muted" style={{ fontSize: 12 }}>{fmtWhen(m.sent_at)}</span>
        {showBox && m.mailbox_email && (
          <span className="muted" style={{ fontSize: 11.5, maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={m.mailbox_email}>
            {m.mailbox_email}
          </span>
        )}
        <span style={{ display: 'flex', gap: 4 }}>
          {m.is_alert && m.transaction_count === 0 && <span className="badge brand">Alert</span>}
          {m.attachments.length > 0 && <span className="badge neutral"><Icon name="paperclip" size={11} /> {m.attachments.length}</span>}
          {m.transaction_count > 0 && <span className="badge mint">{m.transaction_count} recorded</span>}
        </span>
      </div>
    </button>
  );
}

// ---------------------------------------------------------------- email drawer

function EmailDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  return (
    <Dialog onClose={onClose} label="Email" width={600}>
      <EmailBody id={id} />
    </Dialog>
  );
}

function localDate(iso: string | null): string {
  if (!iso) return todayIso();
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function EmailBody({ id }: { id: string }) {
  const close = useDialogClose();
  const router = useRouter();
  const { bump } = useShell();
  const [importing, setImporting] = useState<number | null>(null); // attachment id
  const [needPassword, setNeedPassword] = useState(false);
  const [pdfPassword, setPdfPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  /** Read a statement PDF into a draft import and open its review page. */
  const startImport = async (attachmentId: number, password?: string) => {
    setImporting(attachmentId);
    setImportError(null);
    try {
      const st = await api<{ id: number }>('/statements', {
        method: 'POST',
        body: { attachment_id: attachmentId, password: password || null, remember_password: remember },
      });
      close();
      router.push(`/statements/${st.id}`);
    } catch (e) {
      const code = e instanceof ApiError ? e.code : undefined;
      if (code === 'cas' && e instanceof ApiError && e.detail?.cas_id) {
        close(); // a mutual fund statement: its review is in Investments
        router.push(`/investments/cas/${e.detail.cas_id}`);
        return;
      }
      if (code === 'loan_statement' && e instanceof ApiError) {
        close(); // a lender's loan statement: read in Loans
        router.push(`/loans?attachment=${attachmentId}`);
        return;
      }
      if (code === 'password_required' || code === 'wrong_password') {
        setNeedPassword(true);
        if (code === 'wrong_password' || password) setImportError((e as Error).message);
      } else {
        setImportError((e as Error).message);
        setImporting(null);
      }
    }
  };
  const { quickAdd, openTxn } = useTxn();
  const { data: m, error, reload } = useApi<InboxDetail>(`/inbox/${encodeURIComponent(id)}`);
  const accounts = useApi<Account[]>('/accounts?type=asset&type=cash&type=credit_card');
  const [busy, setBusy] = useState(false);

  const setStatus = async (status: 'new' | 'ignored') => {
    setBusy(true);
    try {
      await api(`/inbox/${encodeURIComponent(id)}`, { method: 'PATCH', body: { status } });
      bump();
      if (status === 'ignored') close();
      else reload();
    } finally {
      setBusy(false);
    }
  };

  /** Open the transaction form, pre-filled from the alert (if recognised) or the email. */
  const record = (useSuggestion: boolean) => {
    if (!m) return;
    const sms = m.source === 'sms';
    const s = useSuggestion ? m.suggestion : null;
    let defaults: TxnDefaults;
    if (s) {
      const name = s.payee ?? s.merchant ?? senderName(m.from_addr);
      defaults = {
        type: s.type,
        date: s.date,
        amount: s.amount ?? undefined, // a foreign payment: you add the rupees charged
        ...(s.foreign_currency && s.foreign_amount ? { foreign_currency: s.foreign_currency, foreign_amount: s.foreign_amount } : {}),
        description: (s.merchant ? `${s.merchant}${s.via ? ` from ${s.via}` : ''}` : m.subject ?? '').slice(0, 255),
        ...(s.type === 'withdrawal'
          ? { source_id: s.account_id ?? undefined, destination_name: name }
          : { source_name: name, destination_id: s.account_id ?? undefined }),
        ...(s.category_id ? { category_id: s.category_id } : {}),
        gmail_message_id: m.id,
        gmail_subject: sms ? `SMS from ${m.from_addr ?? 'your bank'}` : m.subject ?? '',
      };
    } else {
      defaults = {
        date: localDate(m.sent_at),
        description: (sms ? '' : m.subject || '').slice(0, 255),
        ...(sms ? {} : { destination_name: senderName(m.from_addr) }),
        gmail_message_id: m.id,
        gmail_subject: sms ? `SMS from ${m.from_addr ?? 'your bank'}` : m.subject ?? '',
      };
    }
    close();
    // Wait for this drawer's exit animation before opening the form drawer.
    setTimeout(() => quickAdd(defaults), 260);
  };

  if (error) return <><DrawerHead title="Email" /><div className="drawer-body"><ErrorState message={error} onRetry={reload} /></div></>;
  if (!m) return <><DrawerHead title="Loading…" /><div className="drawer-body"><Skeleton variant="block" height={260} /></div></>;

  const s = m.suggestion;
  const account = s?.account_id ? accounts.data?.find((a) => a.id === s.account_id) : undefined;
  const isSms = m.source === 'sms';

  return (
    <>
      <DrawerHead
        title={isSms ? `SMS from ${m.from_addr ?? 'unknown sender'}` : m.subject || '(no subject)'}
        sub={`${isSms ? 'Sent by your phone' : senderName(m.from_addr)} · ${fmtWhen(m.sent_at)}`}
        lead={<span className="ico" style={{ background: 'var(--red-50)', color: 'var(--red-500)' }}><Icon name={isSms ? 'message-square' : 'mail'} size={20} /></span>}
      />
      <div className="drawer-body">
        {m.status === 'ignored' && <div className="note warn" style={{ marginBottom: 14 }}><Icon name="eye-off" size={15} /> {m.twin_id ? `Set aside: the same payment is already in the Inbox as ${isSms ? 'an alert email' : 'an SMS'}, so it isn’t recorded twice. Restore it if it’s a different payment.` : isSms ? (s ? 'You ignored this SMS.' : 'Ignored: MoneyMap couldn’t read a transaction in this SMS.') : 'You ignored this email.'}</div>}
        {s && m.transactions.length === 0 && (
          <div className="card card-pad" style={{ marginBottom: 16, borderColor: 'var(--indigo-200)' }}>
            <div className="sb-section" style={{ padding: '0 0 6px' }}>Transaction alert — read from this {isSms ? 'SMS' : 'email'}</div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 600 }}>
                {s.type === 'withdrawal' ? 'Expense' : 'Income'} · {s.merchant ?? 'Unknown payee'}{s.merchant && s.via ? ` from ${s.via}` : ''}
              </span>
              <span className="fig" style={{ fontSize: 18 }}>
                {s.amount != null ? (
                  <Money amount={rs(s.type === 'withdrawal' ? -s.amount : s.amount)} sign pos={s.type === 'deposit'} />
                ) : null}
                {s.foreign_currency && s.foreign_amount ? (
                  <span className={s.amount != null ? 'muted' : undefined} style={s.amount != null ? { fontSize: 13, marginLeft: 6 } : undefined}>
                    {s.type === 'withdrawal' && s.amount == null ? '−' : ''}{fmtForeign(s.foreign_currency, s.foreign_amount)}
                  </span>
                ) : null}
              </span>
            </div>
            <div className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>
              {fmtDate(s.date)}
              {s.account_last4 && <> · account ending {s.account_last4}{account ? ` (${account.name})` : ' — no matching account; add the number to an account to match it'}</>}
            </div>
            <div style={{ marginTop: 12 }}>
              <Button variant="primary" size="sm" icon="check" onClick={() => record(true)}>Record this transaction</Button>
            </div>
            <div className="hint" style={{ marginTop: 8 }}>
              Opens the form filled in — check it before saving.
              {s.amount == null && ' Paid in another currency: add the rupees charged (card statement or bank app).'}
            </div>
            {m.looks_recorded.length > 0 && (
              <div className="note warn" style={{ marginTop: 12, display: 'block' }}>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', fontWeight: 600 }}>
                  <Icon name="copy-check" size={15} /> Looks already recorded
                </div>
                <div style={{ fontSize: 12.5, margin: '2px 0 6px' }}>
                  Same amount within 2 days — probably from a statement or another alert. If it&apos;s the same payment, ignore this instead of recording it again.
                </div>
                {m.looks_recorded.map((t) => (
                  <TxnRow key={t.id} t={t} onClick={() => { close(); setTimeout(() => openTxn(t), 260); }} />
                ))}
              </div>
            )}
          </div>
        )}
        {m.transactions.length > 0 && (
          <div className="card card-pad" style={{ marginBottom: 16, paddingTop: 12, paddingBottom: 8 }}>
            <div className="sb-section" style={{ padding: '0 0 4px' }}>Recorded as</div>
            {m.transactions.map((t) => (
              <TxnRow key={t.id} t={t} onClick={() => { close(); setTimeout(() => openTxn(t), 260); }} />
            ))}
          </div>
        )}
        <div className="doc">
          <div className="doc-bar">
            <Icon name={isSms ? 'message-square' : 'mail'} size={15} color="var(--red-500)" />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{isSms ? 'SMS' : `Gmail${m.mailbox_email ? ` · ${m.mailbox_email}` : ''}`}</span>
            <span style={{ marginLeft: 'auto' }}>{m.sent_at ? new Date(m.sent_at).toLocaleString('en-IN') : ''}</span>
          </div>
          <div className="doc-meta">
            <div className="from">{m.from_addr}</div>
            {!isSms && <div className="subj">{m.subject}</div>}
          </div>
          <div className="doc-body" style={{ whiteSpace: 'pre-wrap', maxHeight: 360, overflowY: 'auto', wordBreak: 'break-word' }}>
            {m.body_text || m.snippet || '(empty)'}
          </div>
        </div>
        {m.attachments.length > 0 && (
          <div className="stack" style={{ gap: 8, marginTop: 14 }}>
            {m.attachments.map((a) => (
              <div key={a.id} className="pdf">
                <div className="thumb"><Icon name="file-text" size={20} /></div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontWeight: 600, fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.filename}</div>
                  <div className="muted" style={{ fontSize: 12 }}>{a.mime_type ?? 'file'} · {fileSize(a.size)}</div>
                </div>
                <a className="btn btn-secondary btn-sm" style={{ textDecoration: 'none' }} href={`/api/inbox/${encodeURIComponent(m.id)}/attachments/${a.id}`} target="_blank" rel="noreferrer">
                  <Icon name="external-link" size={14} /> Open
                </a>
                <a className="btn btn-ghost btn-sm" style={{ textDecoration: 'none' }} href={`/api/inbox/${encodeURIComponent(m.id)}/attachments/${a.id}?download=true`} title="Download">
                  <Icon name="download" size={14} />
                </a>
                {(a.mime_type === 'application/pdf' || a.filename.toLowerCase().endsWith('.pdf')) && (
                  <Button variant="primary" size="sm" icon="file-input" onClick={() => startImport(a.id)} disabled={importing !== null && !needPassword}>
                    Import statement
                  </Button>
                )}
              </div>
            ))}
            {importing !== null && needPassword && (
              <form
                className="card card-pad"
                onSubmit={(e) => {
                  e.preventDefault();
                  startImport(importing, pdfPassword);
                }}
              >
                <div className="field" style={{ marginBottom: 10 }}>
                  <label htmlFor="pdf-pass">PDF password</label>
                  <input id="pdf-pass" type="password" className="inp" autoComplete="off" value={pdfPassword} onChange={(e) => setPdfPassword(e.target.value)} autoFocus required />
                  <div className="hint">Banks usually use your date of birth (DDMMYYYY), part of your PAN, or your customer ID — check the email text.</div>
                </div>
                <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, marginBottom: 12 }}>
                  <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                  Remember for statements from this sender <span className="muted">(stored encrypted on your server)</span>
                </label>
                {importError && <div className="form-error">{importError}</div>}
                <div style={{ display: 'flex', gap: 8 }}>
                  <Button variant="primary" type="submit">Unlock &amp; read</Button>
                  <Button variant="ghost" onClick={() => { setImporting(null); setNeedPassword(false); setImportError(null); }}>Cancel</Button>
                </div>
              </form>
            )}
            {importError && !needPassword && <div className="form-error">{importError}</div>}
            <div className="muted" style={{ fontSize: 12 }}>
              <b>Import statement</b> reads the PDF into rows you review before anything is added. Bank PDFs are often
              password-protected (usually a date of birth or part of your PAN).
            </div>
          </div>
        )}
        {m.matched_query && <div className="muted t-mono" style={{ fontSize: 11.5, marginTop: 14, wordBreak: 'break-all' }}>Matched: {m.matched_query}</div>}
      </div>
      <div className="drawer-foot">
        {m.status === 'ignored' ? (
          <Button variant="secondary" icon="undo-2" onClick={() => setStatus('new')} disabled={busy}>Restore</Button>
        ) : (
          <Button variant="ghost" icon="eye-off" onClick={() => setStatus('ignored')} disabled={busy}>Ignore</Button>
        )}
        <span className="spacer" />
        <Button variant={s && m.transactions.length === 0 ? 'secondary' : 'primary'} icon="plus" onClick={() => record(false)}>
          {m.transactions.length ? 'Record another' : s ? 'Record by hand' : 'Create transaction'}
        </Button>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- fetch drawer

function humanBytes(n: number): string {
  if (n < 1000) return `${n} B`;
  if (n < 1_000_000) return `${Math.round(n / 1000)} KB`;
  if (n < 1_000_000_000) return `${(n / 1_000_000).toFixed(1)} MB`;
  return `${(n / 1_000_000_000).toFixed(2)} GB`;
}

/** The emails found, grouped by what they matched: tick what to fetch. Ones already in the Inbox are greyed. */
function FoundList({ run, picked, setPicked }: { run: GmailRun; picked: Set<string>; setPicked: (s: Set<string>) => void }) {
  const many = (run.mailbox_ids ?? []).length > 1;
  const groups = new Map<string, { q: number; box: string | null; list: GmailFound[] }>();
  for (const f of run.found) {
    const key = `${many ? f.mb : 0}:${f.q}`;
    if (!groups.has(key)) groups.set(key, { q: f.q, box: many ? f.mailbox : null, list: [] });
    groups.get(key)!.list.push(f);
  }
  const set = (ids: string[], on: boolean) => {
    const next = new Set(picked);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    setPicked(next);
  };
  return (
    <div className="gm-found">
      {[...groups.entries()].map(([key, { q, box, list }], i, all) => {
        const fresh = list.filter((f) => !f.known);
        const on = fresh.filter((f) => picked.has(f.id)).length;
        const sorted = [...list].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
        const firstOfBox = box !== null && (i === 0 || all[i - 1][1].box !== box);
        return (
          <Fragment key={key}>
          {firstOfBox && (
            <div className="gm-box-head" style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 600, color: 'var(--fg-2)', margin: i === 0 ? '0 0 6px' : '12px 0 6px' }}>
              <Icon name="mail" size={13} color="var(--red-500)" /> {box}
            </div>
          )}
          <details className="gm-group" open={run.found.length <= 40}>
            <summary>
              <input
                type="checkbox"
                checked={fresh.length > 0 && on === fresh.length}
                ref={(el) => {
                  if (el) el.indeterminate = on > 0 && on < fresh.length;
                }}
                disabled={fresh.length === 0}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => set(fresh.map((f) => f.id), e.target.checked)}
                aria-label={`Fetch all from ${run.queries[q]?.label ?? 'this search'}`}
              />
              <b>{run.queries[q]?.label ?? 'Search'}</b>
              <span className="muted">{on} of {fresh.length} new{list.length > fresh.length ? ` · ${list.length - fresh.length} already in` : ''}</span>
            </summary>
            {sorted.map((f) => (
              <label key={f.id} className={`gm-mail ${f.known ? 'known' : ''}`}>
                <input type="checkbox" checked={!f.known && picked.has(f.id)} disabled={f.known} onChange={(e) => set([f.id], e.target.checked)} />
                <span className="gm-mail-main">
                  <span className="gm-subject">{f.subject || '(no subject)'}</span>
                  {f.last4 && (
                    <span className="gm-acct">
                      <Icon name={f.account ? 'circle-check' : 'circle-help'} size={13} /> •••• {f.last4}
                      {f.account ? ` · ${f.account}` : ' · no account with these digits'}
                    </span>
                  )}
                  <span className="muted gm-meta">
                    {f.date ? fmtDate(f.date.slice(0, 10)) : '—'} · {(f.from ?? '').replace(/<.*>/, '').trim() || f.from} · {humanBytes(f.size)}
                    {f.known && (f.dup ? ` · Same email already fetched from ${f.dup}` : ' · Already in the Inbox')}
                  </span>
                </span>
              </label>
            ))}
          </details>
          </Fragment>
        );
      })}
    </div>
  );
}

function FetchDrawer({ status, onClose }: { status: GmailStatus; onClose: () => void }) {
  return (
    <Dialog onClose={onClose} label="Fetch from Gmail" width={620}>
      <FetchBody status={status} />
    </Dialog>
  );
}

function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const KIND_ORDER = ['bank_statement', 'credit_card_statement', 'loan_statement', 'mf_statement', 'transaction_alert'];

function FetchBody({ status }: { status: GmailStatus }) {
  const close = useDialogClose();
  const { bump } = useShell();
  const providers = useApi<GmailProvider[]>('/gmail/providers');
  const [from, setFrom] = useState(status.last_fetch_to ?? daysAgo(30));
  const [to, setTo] = useState(todayIso());
  const [selected, setSelected] = useState<string[]>(() => readLocal<string[]>(SEL_KEY, []));
  const [custom, setCustom] = useState<string>(() => readLocal<string>(CUSTOM_KEY, ''));
  const [recent, setRecent] = useState<string[]>(() => readLocal<string[]>(RECENT_KEY, []));
  const customLines = custom.split('\n').map((l) => l.trim()).filter(Boolean);
  const toggleRecent = (q: string) =>
    setCustom((c) => {
      const lines = c.split('\n').map((l) => l.trim()).filter(Boolean);
      return (lines.includes(q) ? lines.filter((l) => l !== q) : [...lines, q]).join('\n');
    });
  const forgetRecent = () => {
    setRecent([]);
    writeLocal(RECENT_KEY, []);
  };
  const [run, setRun] = useState<GmailRun | null>(null);
  const live = status.mailboxes.filter((m) => m.connected);
  const [boxes, setBoxes] = useState<number[]>(() => live.map((m) => m.id)); // the accounts to search
  const [picked, setPicked] = useState<Set<string>>(new Set()); // emails ticked to fetch
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearInterval(timer.current);
    },
    [],
  );

  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  const doEstimate = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const alertIds = new Set((providers.data ?? []).filter((p) => p.kind === 'transaction_alert').map((p) => p.id));
    writeLocal(SEL_KEY, selected.filter((id) => !alertIds.has(id)));
    writeLocal(CUSTOM_KEY, custom);
    try {
      const r = await api<GmailRun>('/gmail/estimate', {
        method: 'POST',
        body: { template_ids: selected, custom: custom.split('\n'), date_from: from, date_to: to, mailbox_ids: live.length > 1 ? boxes : null },
      });
      setRun(r);
      setPicked(new Set(r.found.filter((f) => !f.known).map((f) => f.id))); // everything new, ticked
      // remember the searches that worked, for next time
      const used = customLines.map((l) => l.replace(/\s+/g, ' '));
      const nextRecent = [...used, ...recent.filter((q) => !used.includes(q))].slice(0, RECENT_MAX);
      setRecent(nextRecent);
      writeLocal(RECENT_KEY, nextRecent);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const poll = (id: number) => {
    timer.current = setInterval(async () => {
      try {
        const r = await api<GmailRun>(`/gmail/runs/${id}`);
        setRun(r);
        if (!['running', 'cancelling'].includes(r.status)) {
          if (timer.current) clearInterval(timer.current);
          bump();
        }
      } catch {
        /* keep polling */
      }
    }, 1000);
  };

  const start = async () => {
    if (!run) return;
    setError(null);
    setBusy(true);
    try {
      const r = await api<GmailRun>(`/gmail/runs/${run.id}/start`, { method: 'POST', body: { consent, ids: [...picked] } });
      setRun(r);
      if (['running', 'cancelling'].includes(r.status)) poll(r.id);
      else bump();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    if (run) setRun(await api<GmailRun>(`/gmail/runs/${run.id}/cancel`, { method: 'POST' }));
  };

  const groups = new Map<string, { label: string; list: GmailProvider[] }>();
  for (const p of [...(providers.data ?? [])].sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind))) {
    if (!groups.has(p.kind)) groups.set(p.kind, { label: p.doc_type, list: [] });
    groups.get(p.kind)!.list.push(p);
  }
  const active = run && ['running', 'cancelling'].includes(run.status);
  const finished = run && ['done', 'cancelled', 'error'].includes(run.status);
  const pct = run && run.new_count ? Math.round((run.message_count / run.new_count) * 100) : 0;
  const pickedBytes = run ? run.found.filter((f) => picked.has(f.id)).reduce((a, f) => a + f.size, 0) : 0;
  const overLimit = pickedBytes > status.consent_threshold_mb * 1_000_000;

  return (
    <>
      <DrawerHead title="Fetch from Gmail" sub={`Read-only · ${live.length > 1 ? `${live.length} accounts` : status.email ?? ''}`} lead={<span className="ico" style={{ background: 'var(--red-50)', color: 'var(--red-500)' }}><Icon name="mail-search" size={20} /></span>} />
      <div className="drawer-body">
        {error && <div className="form-error" role="alert">{error}</div>}

        {!run && (
          <form id="gm-fetch" onSubmit={doEstimate}>
            <div className="row2">
              <div className="field">
                <label htmlFor="gm-from">Emails from</label>
                <input id="gm-from" type="date" className="inp" value={from} onChange={(e) => setFrom(e.target.value)} required />
              </div>
              <div className="field">
                <label htmlFor="gm-to">To</label>
                <input id="gm-to" type="date" className="inp" value={to} onChange={(e) => setTo(e.target.value)} required />
              </div>
            </div>
            {status.last_fetch_to && <div className="hint" style={{ marginTop: -8, marginBottom: 14, fontSize: 12, color: 'var(--fg-3)' }}>Starts where your last fetch ended. Emails already in the Inbox are skipped.</div>}
            {live.length > 1 && (
              <div className="field">
                <label>Gmail accounts</label>
                <div className="chips">
                  {live.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      className={`chip ${boxes.includes(m.id) ? 'on' : ''}`}
                      aria-pressed={boxes.includes(m.id)}
                      onClick={() => setBoxes((b) => (b.includes(m.id) ? b.filter((x) => x !== m.id) : [...b, m.id]))}
                    >
                      {m.email}
                    </button>
                  ))}
                </div>
                <div className="hint">The same email in two accounts is fetched once.</div>
              </div>
            )}

            {[...groups.entries()].map(([kind, g]) => (
              <div key={kind} className="field" style={kind === 'transaction_alert' ? { borderTop: '1px solid var(--border)', paddingTop: 14 } : undefined}>
                <label>
                  {g.label}
                  {kind === 'transaction_alert' && (
                    <span className="muted" style={{ fontWeight: 400 }}>
                      {' '}— optional: one email per transaction (can be many), read into transactions for you
                    </span>
                  )}
                </label>
                <div className="chips">
                  {g.list.map((p) => (
                    <button key={p.id} type="button" className={`chip ${selected.includes(p.id) ? 'on' : ''}`} aria-pressed={selected.includes(p.id)} onClick={() => toggle(p.id)}>
                      {p.name}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            <div className="field">
              <label htmlFor="gm-custom">Custom Gmail searches <span className="muted" style={{ fontWeight: 400 }}>(one per line, optional)</span></label>
              <textarea id="gm-custom" className="inp t-mono" style={{ fontSize: 12.5 }} value={custom} onChange={(e) => setCustom(e.target.value)} placeholder={'from:swiggy.in subject:order\nfrom:yourbank.com debited'} />
              <div className="hint">Any Gmail search — another bank&apos;s alerts, receipts, insurance… Don&apos;t add dates; the range above is applied.</div>
              {recent.length > 0 && (
                <div style={{ marginTop: 8 }}>
                  <div className="muted" style={{ fontSize: 12.5, marginBottom: 6, display: 'flex', gap: 10, alignItems: 'center' }}>
                    Searched before — tap to add or remove
                    <button type="button" className="link-btn" style={{ fontSize: 12 }} onClick={forgetRecent}>Clear list</button>
                  </div>
                  <div className="chips">
                    {recent.map((q) => (
                      <button key={q} type="button" className={`chip t-mono ${customLines.includes(q) ? 'on' : ''}`} style={{ fontSize: 12 }} aria-pressed={customLines.includes(q)} onClick={() => toggleRecent(q)}>
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </form>
        )}

        {run && (
          <div className="stack" style={{ gap: 14 }}>
            <div className="card card-pad">
              <div className="kv"><span className="k">Range</span><span className="v">{fmtDate(run.date_from)} – {fmtDate(run.date_to)}</span></div>
              <div className="kv"><span className="k">Found</span><span className="v">{run.matched_count} · {run.matched_count - run.new_count} already in the Inbox</span></div>
              {run.status === 'estimated' ? (
                <div className="kv"><span className="k">Ticked to fetch</span><span className="v">{picked.size} · about {humanBytes(pickedBytes)}</span></div>
              ) : (
                <div className="kv"><span className="k">Fetching</span><span className="v">{run.new_count} · about {run.bytes_human}</span></div>
              )}
            </div>
            {run.status === 'estimated' && run.found.length > 0 && <FoundList run={run} picked={picked} setPicked={setPicked} />}
            {run.status === 'estimated' && run.new_count === 0 && <div className="note privacy"><Icon name="check" size={15} /> Nothing new to fetch for this range.</div>}
            {run.status === 'estimated' && overLimit && (
              <label className="note warn" style={{ cursor: 'pointer' }}>
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
                <span>This is more than {status.consent_threshold_mb >= 1000 ? `${status.consent_threshold_mb / 1000} GB` : `${status.consent_threshold_mb} MB`}. I understand about <b>{humanBytes(pickedBytes)}</b> will be downloaded to the server.</span>
              </label>
            )}
            {(active || finished) && (
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                  <span>{run.progress}</span>
                  <span className="muted">{pct}%</span>
                </div>
                <div className="imp-bar"><i style={{ width: `${pct}%` }} /></div>
                {run.status === 'done' && <div className="note privacy" style={{ marginTop: 10 }}><Icon name="check" size={15} /> Done — {run.message_count} email(s) and {run.attachment_count} attachment(s) added to the Inbox.</div>}
                {run.status === 'cancelled' && <div className="note warn" style={{ marginTop: 10 }}>Stopped. {run.message_count} email(s) were fetched and kept.</div>}
                {run.status === 'error' && <div className="form-error" style={{ marginTop: 10 }}>{run.error}</div>}
              </div>
            )}
            <details>
              <summary className="muted" style={{ fontSize: 12.5, cursor: 'pointer' }}>Gmail searches used ({run.queries.length})</summary>
              <div className="imp-log" style={{ height: 'auto', maxHeight: 180, marginTop: 8 }}>
                {run.queries.map((qq, i) => <div key={i}><span className="ok">{qq.label}</span> <span className="dim">{qq.query}</span></div>)}
              </div>
            </details>
          </div>
        )}
      </div>
      <div className="drawer-foot">
        {run?.status === 'estimated' && <Button variant="ghost" onClick={() => setRun(null)}>Back</Button>}
        {active && <Button variant="ghost" icon="square" onClick={cancel} disabled={run?.status === 'cancelling'}>Stop</Button>}
        <span className="spacer" />
        <Button variant="secondary" onClick={close}>{finished ? 'Close' : 'Cancel'}</Button>
        {!run && <Button variant="primary" type="submit" form="gm-fetch" disabled={busy || (live.length > 1 && boxes.length === 0)}>{busy ? 'Searching Gmail…' : 'Check what’s there'}</Button>}
        {run?.status === 'estimated' && run.new_count > 0 && (
          <Button variant="primary" icon="download" onClick={start} disabled={busy || picked.size === 0 || (overLimit && !consent)}>
            Fetch {picked.size} email{picked.size === 1 ? '' : 's'}
          </Button>
        )}
      </div>
    </>
  );
}
