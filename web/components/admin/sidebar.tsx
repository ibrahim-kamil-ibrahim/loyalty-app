'use client';

import { useTranslations } from 'next-intl';
import { Link, usePathname } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { WafaLogo } from '@/components/brand-logo';
import {
  AuditIcon,
  BroadcastIcon,
  BusinessesIcon,
  CardsIcon,
  CoinIcon,
  CustomersIcon,
  DashboardIcon,
  FraudIcon,
  OwnersIcon,
  ReportsIcon,
  SettingsIcon,
} from './icons';

type NavItem = {
  href: string;
  key: string;
  Icon: (props: { className?: string }) => React.ReactNode;
  exact?: boolean;
};

const NAV: NavItem[] = [
  { href: '/admin', key: 'dashboard', Icon: DashboardIcon, exact: true },
  { href: '/admin/businesses', key: 'businesses', Icon: BusinessesIcon },
  { href: '/admin/cards', key: 'cards', Icon: CardsIcon },
  { href: '/admin/owners', key: 'owners', Icon: OwnersIcon },
  { href: '/admin/customers', key: 'customers', Icon: CustomersIcon },
  { href: '/admin/fraud', key: 'fraud', Icon: FraudIcon },
  { href: '/admin/ebirr-payments', key: 'ebirrPayments', Icon: CoinIcon },
  { href: '/admin/telebirr-payments', key: 'telebirrPayments', Icon: CoinIcon },
  { href: '/admin/fs-orders', key: 'fsOrders', Icon: CardsIcon },
  { href: '/admin/broadcast', key: 'broadcast', Icon: BroadcastIcon },
  { href: '/admin/reports', key: 'reports', Icon: ReportsIcon },
  { href: '/admin/audit-logs', key: 'audit', Icon: AuditIcon },
  { href: '/admin/settings', key: 'settings', Icon: SettingsIcon },
];

/** Admin navigation: static on desktop, slide-over on mobile. */
export function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslations('admin.nav');
  const pathname = usePathname();

  const isActive = (href: string, exact?: boolean) =>
    exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <>
      {open ? (
        <button
          type="button"
          aria-label={t('closeMenu')}
          className="fixed inset-0 z-30 bg-slate-900/40 backdrop-blur-[2px] lg:hidden"
          onClick={onClose}
        />
      ) : null}

      <aside
        className={cn(
          'fixed inset-y-0 start-0 z-40 flex w-64 shrink-0 flex-col border-e border-brand/10 bg-white transition-transform duration-200 lg:static lg:translate-x-0',
          open ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="flex items-center gap-3 px-5 py-5">
          <WafaLogo width={62} priority />
          <div className="leading-tight">
            <p className="text-sm font-semibold text-brand">{t('brand')}</p>
            <p className="text-[11px] font-medium tracking-wider text-foreground/40 uppercase">
              {t('portal')}
            </p>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 pb-4" aria-label={t('brand')}>
          <ul className="flex flex-col gap-0.5">
            {NAV.map(({ href, key, Icon, exact }) => {
              const active = isActive(href, exact);
              return (
                <li key={key}>
                  <Link
                    href={href}
                    onClick={onClose}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition',
                      active
                        ? 'bg-brand text-white shadow-sm'
                        : 'text-foreground/60 hover:bg-brand-soft hover:text-brand',
                    )}
                  >
                    <Icon className="size-[18px]" />
                    {t(key)}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="border-t border-brand/10 px-5 py-4 text-[11px] text-foreground/35">
          {t('footer')}
        </div>
      </aside>
    </>
  );
}
