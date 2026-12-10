import { hasLocale } from 'next-intl';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { LocaleSwitcher } from '@/components/locale-switcher';

/** Shared chrome for the Terms / Privacy / Coin Policy pages. */
export default async function LegalLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const t = await getTranslations('legal');

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col px-6 py-8">
      <header className="flex items-center justify-between gap-4 border-b border-brand/10 pb-5">
        <Link href="/" className="flex items-center gap-3">
          <span className="grid size-9 place-items-center rounded-full bg-brand text-sm font-semibold text-accent">
            L
          </span>
          <span className="text-sm font-semibold tracking-[0.16em] text-brand uppercase">
            {t('hub')}
          </span>
        </Link>
        <LocaleSwitcher />
      </header>

      <main className="flex-1 py-8">{children}</main>

      <footer className="flex items-center justify-between gap-3 border-t border-brand/10 pt-5 text-xs text-foreground/50">
        <Link href="/" className="underline-offset-2 hover:text-brand hover:underline">
          {t('backHome')}
        </Link>
        <span>{t('contact')}</span>
      </footer>
    </div>
  );
}
