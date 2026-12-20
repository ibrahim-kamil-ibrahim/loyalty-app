'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Alert, Button } from './ui';

/**
 * Success banner for a password the server just generated. The plaintext only
 * exists at this moment; only its hash is stored.
 */
export function GeneratedPasswordAlert({
  label,
  password,
}: {
  label: string;
  password: string;
}) {
  const t = useTranslations('common');
  const [copied, setCopied] = useState(false);

  async function copy(): Promise<void> {
    await navigator.clipboard.writeText(password);
    setCopied(true);
  }

  return (
    <Alert tone="success" className="mb-4">
      <div className="flex flex-wrap items-center gap-2">
        <span>{label}</span>
        <code className="rounded bg-black/5 px-2 py-0.5 font-mono text-xs">{password}</code>
        <Button size="sm" variant="secondary" onClick={() => void copy()}>
          {copied ? t('copied') : t('copy')}
        </Button>
      </div>
    </Alert>
  );
}
