'use client';

import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import type { CardDesignTemplate } from '@/lib/api/cards';

const TEMPLATES: Record<
  CardDesignTemplate,
  { bg: string; printBg: string; accent: string; label: string }
> = {
  'navy-gold': {
    bg: 'bg-gradient-to-br from-[#0E2340] via-[#16345B] to-[#0B1B31]',
    printBg: 'linear-gradient(135deg, #0E2340 0%, #16345B 55%, #0B1B31 100%)',
    accent: '#E6B450',
    label: 'Navy & Gold',
  },
  'emerald-gold': {
    bg: 'bg-gradient-to-br from-[#0A2E25] via-[#114B3C] to-[#07211A]',
    printBg: 'linear-gradient(135deg, #0A2E25 0%, #114B3C 55%, #07211A 100%)',
    accent: '#E6B450',
    label: 'Emerald & Gold',
  },
  'obsidian-gold': {
    bg: 'bg-gradient-to-br from-[#14171F] via-[#232836] to-[#0C0E13]',
    printBg: 'linear-gradient(135deg, #14171F 0%, #232836 55%, #0C0E13 100%)',
    accent: '#E6B450',
    label: 'Obsidian & Gold',
  },
};

export function MasterCardPreview({
  businessName,
  cardCode,
  qrToken,
  designTemplate,
  onPrint,
  printLabel = 'Print card',
}: {
  businessName: string;
  cardCode: string;
  qrToken: string;
  designTemplate: CardDesignTemplate;
  onPrint?: (qrDataUrl: string) => void;
  printLabel?: string;
}) {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const style = TEMPLATES[designTemplate] ?? TEMPLATES['navy-gold'];

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(qrToken, {
      width: 240,
      margin: 1,
      color: { dark: '#0E2340', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [qrToken]);

  return (
    <div className="flex flex-col gap-2">
      <div
        className={`relative aspect-[1.586/1] w-full overflow-hidden rounded-2xl p-5 text-white shadow-lg ring-1 ring-amber-300/30 ${style.bg}`}
      >
        <div className="pointer-events-none absolute -end-10 -top-10 size-36 rounded-full bg-amber-300/15 blur-2xl" />
        <div className="flex h-full flex-col justify-between">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[10px] font-semibold tracking-[0.2em] text-amber-300/90 uppercase">
                Loyalty Member Card
              </p>
              <h3 className="mt-1 line-clamp-1 text-base font-bold tracking-tight text-white">
                {businessName}
              </h3>
            </div>
            <div className="flex items-center -space-x-2">
              <span className="size-6 rounded-full bg-[#EB001B]/90" />
              <span className="size-6 rounded-full bg-[#F79E1B]/90" />
            </div>
          </div>

          <div className="flex items-end justify-between gap-3">
            <div>
              <p className="text-[10px] tracking-wider text-white/60 uppercase">Card ID</p>
              <p className="font-mono text-sm font-bold tracking-widest text-amber-300">
                {cardCode}
              </p>
              <p className="mt-1 text-[10px] text-white/55">Single-business pass</p>
            </div>
            <div className="rounded-xl bg-white p-1.5 shadow-sm">
              {qrDataUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={qrDataUrl} alt={cardCode} className="size-16 rounded-md" />
              ) : (
                <div className="size-16 animate-pulse rounded-md bg-slate-200" />
              )}
            </div>
          </div>
        </div>
      </div>

      {onPrint ? (
        <button
          type="button"
          onClick={() => onPrint(qrDataUrl)}
          disabled={!qrDataUrl}
          className="inline-flex items-center justify-center rounded-xl border border-brand/15 bg-white px-3 py-2 text-xs font-semibold text-brand transition hover:bg-brand-soft disabled:opacity-50"
        >
          {printLabel}
        </button>
      ) : null}
    </div>
  );
}

export function openSingleCardPrintWindow(card: {
  businessName: string;
  cardCode: string;
  designTemplate: CardDesignTemplate;
  qrDataUrl: string;
}) {
  const style = TEMPLATES[card.designTemplate] ?? TEMPLATES['navy-gold'];
  const win = window.open('', '_blank', 'width=520,height=380');
  if (!win) return;

  const esc = (v: string) =>
    v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  win.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${esc(card.cardCode)}</title>
  <style>
    @page { size: 85.6mm 53.98mm; margin: 0; }
    body { margin: 0; padding: 16px; display: flex; justify-content: center; align-items: center; min-height: 100vh; font-family: system-ui, sans-serif; background: #f5f5f5; }
    .card {
      width: 85.6mm; height: 53.98mm; border-radius: 4mm; padding: 5mm; box-sizing: border-box;
      background: ${style.printBg}; color: #fff; display: flex; flex-direction: column; justify-content: space-between;
      -webkit-print-color-adjust: exact; print-color-adjust: exact;
    }
    .top { display: flex; justify-content: space-between; align-items: flex-start; }
    .tag { font-size: 7pt; letter-spacing: 1.5px; text-transform: uppercase; color: ${style.accent}; font-weight: 700; }
    .biz { font-size: 12pt; font-weight: 800; margin-top: 2px; }
    .circles { display: flex; }
    .c1, .c2 { width: 6mm; height: 6mm; border-radius: 50%; }
    .c1 { background: #EB001B; opacity: 0.9; }
    .c2 { background: #F79E1B; opacity: 0.9; margin-left: -2mm; }
    .bottom { display: flex; justify-content: space-between; align-items: flex-end; }
    .label { font-size: 6.5pt; text-transform: uppercase; color: rgba(255,255,255,0.65); }
    .code { font-family: monospace; font-size: 10.5pt; font-weight: 800; letter-spacing: 1.5px; color: ${style.accent}; margin-top: 1px; }
    .qr { background: #fff; padding: 1.5mm; border-radius: 2mm; }
    .qr img { width: 17mm; height: 17mm; display: block; }
    @media print { body { background: none; padding: 0; } }
  </style>
</head>
<body>
  <div class="card">
    <div class="top">
      <div>
        <div class="tag">Loyalty Member Card</div>
        <div class="biz">${esc(card.businessName)}</div>
      </div>
      <div class="circles"><div class="c1"></div><div class="c2"></div></div>
    </div>
    <div class="bottom">
      <div>
        <div class="label">Card ID</div>
        <div class="code">${esc(card.cardCode)}</div>
      </div>
      <div class="qr"><img src="${card.qrDataUrl}" alt="${esc(card.cardCode)}" /></div>
    </div>
  </div>
  <script>window.onload = () => { window.print(); };</script>
</body>
</html>`);
  win.document.close();
}
