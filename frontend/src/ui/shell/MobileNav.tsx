'use client';
import { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useApi } from '../contexts/ShellCtx';
import { useTxn } from '../contexts/TxnCtx';
import { Dialog, useDialogClose } from '../primitives/Dialog';
import { Icon } from '../primitives/Icon';
import { DrawerHead } from '../shared/DrawerHead';
import { IMPORT, MAIN, TOOLS, isActive, type NavItem } from './nav';

/** Phones: the bar at the bottom (it replaces the sidebar), with quick add in the middle. */
export function MobileNav() {
  const pathname = usePathname();
  const { quickAdd } = useTxn();
  const inbox = useApi<{ new: number }>('/inbox/counts');
  const [more, setMore] = useState(false);
  const waiting = inbox.data?.new ?? 0;

  const tab = (href: string, label: string, icon: string, count = 0) => (
    <Link href={href} className={`mnav-item ${isActive(pathname, href) ? 'active' : ''}`} aria-current={isActive(pathname, href) ? 'page' : undefined}>
      <Icon name={icon} size={21} />
      <span>{label}</span>
      {count > 0 && <b className="mnav-count" aria-label={`${count} to do`}>{count > 99 ? '99+' : count}</b>}
    </Link>
  );
  const inBar = ['/', '/transactions', '/inbox'].some((h) => isActive(pathname, h));

  return (
    <>
      <nav className="mnav" aria-label="Main">
        {tab('/', 'Overview', 'layout-dashboard')}
        {tab('/transactions', 'Transactions', 'arrow-left-right')}
        <button type="button" className="mnav-add" aria-label="Add transaction" onClick={() => quickAdd()}>
          <Icon name="plus" size={26} />
        </button>
        {tab('/inbox', 'Inbox', 'inbox', waiting)}
        <button type="button" className={`mnav-item ${inBar ? '' : 'active'}`} aria-haspopup="dialog" onClick={() => setMore(true)}>
          <Icon name="menu" size={21} />
          <span>More</span>
        </button>
      </nav>
      {more && (
        <Dialog onClose={() => setMore(false)} label="All pages" width={420}>
          <AllPages pathname={pathname} />
        </Dialog>
      )}
    </>
  );
}

function AllPages({ pathname }: { pathname: string }) {
  const close = useDialogClose();
  const group = (title: string, items: NavItem[]) => (
    <section>
      <h4 className="mnav-title">{title}</h4>
      <div className="mnav-grid">
        {items.map((it) => (
          <Link key={it.href} href={it.href} onClick={close} className={isActive(pathname, it.href) ? 'active' : ''} aria-current={isActive(pathname, it.href) ? 'page' : undefined}>
            <Icon name={it.icon} size={20} />
            <span>{it.label}</span>
          </Link>
        ))}
      </div>
    </section>
  );
  return (
    <>
      <DrawerHead title="All pages" />
      <div className="drawer-body">
        {group('Money', MAIN)}
        {group('Import', IMPORT)}
        {group('Setup', TOOLS)}
      </div>
    </>
  );
}
