export interface NavItem {
  href: string;
  label: string;
  icon: string;
  count?: number;
}

// Each feature adds its pages here (the sidebar, and "More" on phones).
export const MAIN: NavItem[] = [
  { href: '/', label: 'Overview', icon: 'layout-dashboard' },
  { href: '/transactions', label: 'Transactions', icon: 'arrow-left-right' },
  { href: '/accounts', label: 'Accounts', icon: 'landmark' },
  { href: '/credit-cards', label: 'Credit cards', icon: 'credit-card' },
  { href: '/loans', label: 'Loans', icon: 'hand-coins' },
  { href: '/investments', label: 'Investments', icon: 'trending-up' },
  { href: '/people', label: 'People', icon: 'handshake' },
  { href: '/savings-plan', label: 'Savings plan', icon: 'chart-pie' },
  { href: '/budgets', label: 'Budgets', icon: 'gauge' },
  { href: '/bills', label: 'Bills', icon: 'receipt-text' },
  { href: '/groceries', label: 'Groceries', icon: 'shopping-basket' },
  { href: '/piggy-banks', label: 'Piggy banks', icon: 'piggy-bank' },
];

// Gmail import: fetched emails and the statements read from them (or uploaded).
export const IMPORT: NavItem[] = [
  { href: '/inbox', label: 'Inbox', icon: 'inbox' },
  { href: '/statements', label: 'Statements', icon: 'file-spreadsheet' },
];

export const TOOLS: NavItem[] = [
  { href: '/guide', label: 'Guide', icon: 'compass' },
  { href: '/categories', label: 'Categories & tags', icon: 'tags' },
  { href: '/rules', label: 'Rules', icon: 'zap' },
  { href: '/settings', label: 'Settings', icon: 'settings' },
];

export function isActive(pathname: string, href: string): boolean {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}
