'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { Link, useRouter } from '@/i18n/navigation';
import { getMe, login, logout } from '@/lib/api/auth';
import { ApiError, getAccessToken, refreshSession } from '@/lib/api/client';
import { LocaleSwitcher } from '@/components/locale-switcher';
import { Alert, Button, Field, Input, Spinner } from '@/components/admin/ui';

/** Business Owner sign-in. Non-owner accounts are rejected and signed out. */
export default function OwnerLoginPage() {
  const t = useTranslations('owner.login');
  const router = useRouter();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const hasSession = getAccessToken() !== null || (await refreshSession('owner'));
      if (!hasSession || cancelled) return;
      try {
        const me = await getMe();
        if (!cancelled && me.role === 'OWNER') {
          router.replace('/owner');
        }
      } catch {
        // Stay on login page.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(null);

    try {
      const result = await login(email, password);
      if (result.role !== 'OWNER') {
        await logout();
        setError(t('notOwner'));
        return;
      }
      router.replace('/owner');
    } catch (err) {
      if (err instanceof ApiError) {
        setError(t('invalid'));
      } else {
        setError('Cannot reach the API server. Make sure the backend is running.');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative flex min-h-dvh flex-col overflow-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-40 -end-32 -z-10 size-[32rem] rounded-full bg-accent/20 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-56 -start-40 -z-10 size-[28rem] rounded-full bg-brand/10 blur-3xl"
      />

      <header className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-6 py-6">
        <Link href="/" className="flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-full bg-brand text-base font-semibold text-accent">
            L
          </span>
          <span className="text-sm font-semibold tracking-[0.18em] text-brand uppercase">
            Loyalty Business
          </span>
        </Link>
        <LocaleSwitcher />
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 items-center px-6 py-10">
        <div className="grid w-full overflow-hidden rounded-3xl border border-brand/10 bg-white shadow-xl lg:grid-cols-[1.1fr_1fr]">
          <section className="relative hidden flex-col justify-between gap-10 bg-brand p-10 text-white lg:flex">
            <div>
              <p className="text-xs font-semibold tracking-[0.2em] text-accent uppercase">
                Business Owner
              </p>
              <h1 className="mt-4 text-3xl leading-tight font-semibold text-balance">
                {t('panelTitle')}
              </h1>
              <p className="mt-3 max-w-sm text-sm leading-relaxed text-white/70">
                {t('panelBody')}
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs text-white/50">
              <span className="size-1.5 rounded-full bg-accent" />
              Loyalty Coin Platform · Addis Ababa
            </div>
          </section>

          <section className="p-7 sm:p-10">
            <h2 className="text-xl font-semibold text-brand">{t('title')}</h2>
            <p className="mt-1 text-sm text-foreground/55">{t('subtitle')}</p>

            <form className="mt-6 flex flex-col gap-4" onSubmit={onSubmit} noValidate>
              {error ? <Alert tone="error">{error}</Alert> : null}

              <Field label={t('email')} htmlFor="email">
                <Input
                  id="email"
                  type="email"
                  autoComplete="username"
                  placeholder={t('emailPlaceholder')}
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  required
                />
              </Field>

              <Field label={t('password')} htmlFor="password">
                <Input
                  id="password"
                  type="password"
                  autoComplete="current-password"
                  placeholder={t('passwordPlaceholder')}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                />
              </Field>

              <Button type="submit" disabled={busy || !email || !password} className="mt-1">
                {busy ? <Spinner /> : null}
                {busy ? t('submitting') : t('submit')}
              </Button>
            </form>

            <Link
              href="/"
              className="mt-6 inline-block text-xs font-medium text-foreground/45 underline-offset-2 hover:text-brand hover:underline"
            >
              {t('backHome')}
            </Link>
          </section>
        </div>
      </main>
    </div>
  );
}
