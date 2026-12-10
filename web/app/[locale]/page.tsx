import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { LocaleSwitcher } from '@/components/locale-switcher';

type HomePageProps = {
  params: Promise<{ locale: string }>;
};

const principles = ['business', 'ledger', 'languages'] as const;

export default async function HomePage({ params }: HomePageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  const t = await getTranslations('home');
  const tLegal = await getTranslations('legal');

  return (
    <div className="relative isolate flex min-h-dvh flex-col overflow-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-40 -right-32 -z-10 size-[34rem] rounded-full bg-accent/20 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-56 -left-40 -z-10 size-[30rem] rounded-full bg-brand/10 blur-3xl"
      />

      <header className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4 px-6 py-6">
        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="grid size-10 place-items-center rounded-full bg-brand text-base font-semibold text-accent ring-1 ring-brand/20 ring-offset-2 ring-offset-background"
          >
            L
          </span>
          <span className="text-sm font-semibold tracking-[0.18em] text-brand uppercase">
            Loyalty Coin
          </span>
        </div>
        <LocaleSwitcher />
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center px-6 py-10 sm:py-16">
        <div className="max-w-3xl">
          <p className="flex items-center gap-2 text-xs font-semibold tracking-[0.2em] text-brand/70 uppercase">
            <span className="inline-block size-1.5 rounded-full bg-accent" />
            {t('eyebrow')}
          </p>

          <h1 className="mt-6 text-4xl leading-[1.05] font-semibold tracking-tight text-balance text-brand sm:text-5xl lg:text-6xl">
            {t('title')}
          </h1>

          <p className="mt-6 max-w-2xl text-base leading-relaxed text-foreground/75 sm:text-lg">
            {t('tagline')}
          </p>

          <div className="mt-8 flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-2 rounded-full bg-brand px-3.5 py-1.5 text-xs font-semibold text-white">
              <span className="inline-block size-1.5 rounded-full bg-accent" />
              {t('status')}
            </span>
            <span className="text-sm text-foreground/60">{t('note')}</span>
          </div>
        </div>

        <ul className="mt-14 grid gap-4 sm:grid-cols-3">
          {principles.map((key, index) => (
            <li
              key={key}
              className="rounded-2xl border border-brand/10 bg-white/60 p-5 shadow-sm backdrop-blur-sm"
            >
              <span className="text-xs font-semibold tracking-[0.18em] text-accent">
                {String(index + 1).padStart(2, '0')}
              </span>
              <h2 className="mt-3 text-sm font-semibold text-brand">
                {t(`principles.${key}.title`)}
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-foreground/65">
                {t(`principles.${key}.body`)}
              </p>
            </li>
          ))}
        </ul>
      </main>

      <footer className="mx-auto w-full max-w-5xl px-6 pb-8">
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-brand/10 pt-5 text-xs text-foreground/50">
          <p>{t('footer')}</p>
          <nav className="flex flex-wrap gap-4" aria-label={tLegal('hub')}>
            <Link href="/legal/terms" className="hover:text-brand hover:underline">
              {tLegal('terms.title')}
            </Link>
            <Link href="/legal/privacy" className="hover:text-brand hover:underline">
              {tLegal('privacy.title')}
            </Link>
            <Link href="/legal/coin-policy" className="hover:text-brand hover:underline">
              {tLegal('coinPolicy.title')}
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
