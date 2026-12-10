import { getTranslations, setRequestLocale } from 'next-intl/server';

export default async function CoinPolicyPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);

  const t = await getTranslations('legal.coinPolicy');

  return (
    <article className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold tracking-tight text-brand">{t('title')}</h1>
      <p className="text-xs font-medium tracking-wide text-foreground/40 uppercase">
        {t('updated')}
      </p>
      <p className="text-sm leading-relaxed text-foreground/75">{t('p1')}</p>
      <p className="text-sm leading-relaxed text-foreground/75">{t('p2')}</p>
    </article>
  );
}
