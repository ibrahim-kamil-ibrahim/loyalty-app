'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import QRCode from 'qrcode';
import { API_URL } from '@/lib/api/client';
import type { CardDesignTemplate } from '@/lib/api/cards';

const TEMPLATES: Record<
  CardDesignTemplate,
  { bg: string; printBg: string; accent: string }
> = {
  'navy-gold': {
    bg: 'bg-gradient-to-br from-[#101C2C] via-[#172B43] to-[#0B1420]',
    printBg: 'linear-gradient(135deg, #101C2C 0%, #172B43 55%, #0B1420 100%)',
    accent: '#72E6B5',
  },
  'emerald-gold': {
    bg: 'bg-gradient-to-br from-[#101C2C] via-[#1D4A45] to-[#0A1F1C]',
    printBg: 'linear-gradient(135deg, #101C2C 0%, #1D4A45 55%, #0A1F1C 100%)',
    accent: '#72E6B5',
  },
  'obsidian-gold': {
    bg: 'bg-gradient-to-br from-[#101C2C] via-[#172B43] to-[#080F18]',
    printBg: 'linear-gradient(135deg, #101C2C 0%, #172B43 55%, #080F18 100%)',
    accent: '#72E6B5',
  },
};

export function resolveCardImageUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  if (path.startsWith('http://') || path.startsWith('https://') || path.startsWith('data:')) {
    return path;
  }
  return `${API_URL}${path.startsWith('/') ? path : `/${path}`}`;
}

function businessInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'LC';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

export function MasterCardPreview({
  businessName,
  businessLogoUrl,
  cardCode,
  qrToken,
  designTemplate,
  frontImageUrl,
  backImageUrl,
  onPrint,
  printLabel,
  frontLabel,
  backLabel,
}: {
  businessName: string;
  businessLogoUrl?: string | null;
  cardCode: string;
  qrToken: string;
  designTemplate: CardDesignTemplate;
  frontImageUrl?: string | null;
  backImageUrl?: string | null;
  onPrint?: (qrDataUrl: string) => void;
  printLabel?: string;
  frontLabel?: string;
  backLabel?: string;
}) {
  const t = useTranslations('admin.cards');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [side, setSide] = useState<'front' | 'back'>('front');
  const style = TEMPLATES[designTemplate] ?? TEMPLATES['navy-gold'];
  const printText = printLabel ?? t('printOne');
  const frontText = frontLabel ?? t('frontSide');
  const backText = backLabel ?? t('backSide');
  const frontBg = resolveCardImageUrl(frontImageUrl);
  const backBg = resolveCardImageUrl(backImageUrl);
  const logoSrc = resolveCardImageUrl(businessLogoUrl);
  const initials = businessInitials(businessName);

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(qrToken, {
      width: 240,
      margin: 1,
      color: { dark: '#101C2C', light: '#FFFFFF' },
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
      <div className="flex items-center justify-end gap-1">
        <button
          type="button"
          onClick={() => setSide('front')}
          className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
            side === 'front'
              ? 'bg-brand text-white'
              : 'bg-white text-foreground/60 hover:bg-brand-soft'
          }`}
        >
          {frontText}
        </button>
        <button
          type="button"
          onClick={() => setSide('back')}
          className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
            side === 'back'
              ? 'bg-brand text-white'
              : 'bg-white text-foreground/60 hover:bg-brand-soft'
          }`}
        >
          {backText}
        </button>
      </div>

      {side === 'front' ? (
        <div
          className={`relative aspect-[1.586/1] w-full overflow-hidden rounded-2xl p-5 text-white shadow-lg ring-1 ring-amber-300/30 ${style.bg}`}
          style={
            frontBg
              ? {
                  backgroundImage: `linear-gradient(180deg, rgba(10,16,28,0.35), rgba(10,16,28,0.55)), url(${frontBg})`,
                  backgroundSize: 'cover',
                  backgroundPosition: 'center',
                }
              : undefined
          }
        >
          <div className="pointer-events-none absolute -end-10 -top-10 size-36 rounded-full bg-amber-300/15 blur-2xl" />
          <div className="relative flex h-full flex-col justify-between">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-semibold tracking-[0.2em] text-amber-300/90 uppercase">
                  {t('cardBrand')}
                </p>
                <h3 className="mt-1 line-clamp-1 text-base font-bold tracking-tight text-white">
                  {businessName}
                </h3>
              </div>
              {logoSrc ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={logoSrc}
                  alt={businessName}
                  className="h-10 w-auto max-w-[76px] shrink-0 object-contain drop-shadow-sm"
                />
              ) : (
                <span className="shrink-0 text-sm font-extrabold tracking-wider text-amber-300">
                  {initials}
                </span>
              )}
            </div>

            <div className="flex items-end justify-between gap-3">
              <div>
                <p className="text-[10px] tracking-wider text-white/70 uppercase">
                  {t('cardIdLabel')}
                </p>
                <p className="font-mono text-sm font-bold tracking-widest text-amber-300">
                  {cardCode}
                </p>
              </div>
              <p className="text-[10px] font-medium text-white/75">{t('cardPassLabel')}</p>
            </div>
          </div>
        </div>
      ) : (
        <div
          className={`relative aspect-[1.586/1] w-full overflow-hidden rounded-2xl p-5 text-white shadow-lg ring-1 ring-amber-300/30 ${style.bg}`}
          style={
            backBg
              ? {
                  backgroundImage: `linear-gradient(180deg, rgba(10,16,28,0.4), rgba(10,16,28,0.65)), url(${backBg})`,
                  backgroundSize: 'cover',
                  backgroundPosition: 'center',
                }
              : undefined
          }
        >
          <div className="relative flex h-full flex-col justify-between">
            <div className="h-6 w-full rounded bg-black/55" />
            <div className="flex items-end justify-between gap-3">
              <div>
                <p className="text-[10px] font-semibold tracking-wider text-white/75 uppercase">
                  {businessName}
                </p>
                <p className="mt-0.5 font-mono text-xs font-bold tracking-widest text-amber-300">
                  {cardCode}
                </p>
                <p className="mt-1 text-[10px] text-white/65">{t('cardScanHint')}</p>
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
      )}

      {onPrint ? (
        <button
          type="button"
          onClick={() => onPrint(qrDataUrl)}
          disabled={!qrDataUrl}
          className="inline-flex items-center justify-center rounded-xl border border-brand/15 bg-white px-3 py-2 text-xs font-semibold text-brand transition hover:bg-brand-soft disabled:opacity-50"
        >
          {printText}
        </button>
      ) : null}
    </div>
  );
}

type PrintableCard = {
  businessName: string;
  businessLogoUrl?: string | null;
  cardCode: string;
  qrToken: string;
  designTemplate: CardDesignTemplate;
  frontImageUrl?: string | null;
  backImageUrl?: string | null;
};

export type CardPrintLabels = {
  brand: string;
  cardId: string;
  pass: string;
  scanHint: string;
};

function renderPrintablePairHtml(
  card: PrintableCard,
  qrDataUrl: string,
  labels: CardPrintLabels,
): string {
  const style = TEMPLATES[card.designTemplate] ?? TEMPLATES['navy-gold'];
  const esc = (v: string) =>
    v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const frontImg = resolveCardImageUrl(card.frontImageUrl);
  const backImg = resolveCardImageUrl(card.backImageUrl);
  const logoImg = resolveCardImageUrl(card.businessLogoUrl);
  const initials = esc(businessInitials(card.businessName));
  const logoHtml = logoImg
    ? `<img class="biz-logo" src="${esc(logoImg)}" alt="${esc(card.businessName)}" />`
    : `<div class="biz-monogram" style="color:${style.accent}">${initials}</div>`;
  const frontBgCss = frontImg
    ? `background-image: linear-gradient(180deg, rgba(10,16,28,0.35), rgba(10,16,28,0.55)), url('${esc(frontImg)}'); background-size: cover; background-position: center;`
    : `background: ${style.printBg};`;
  const backBgCss = backImg
    ? `background-image: linear-gradient(180deg, rgba(10,16,28,0.4), rgba(10,16,28,0.65)), url('${esc(backImg)}'); background-size: cover; background-position: center;`
    : `background: ${style.printBg};`;

  return `
  <div class="page">
    <div class="card" style="${frontBgCss}">
      <div class="top">
        <div>
          <div class="tag" style="color:${style.accent}">${esc(labels.brand)}</div>
          <div class="biz">${esc(card.businessName)}</div>
        </div>
        ${logoHtml}
      </div>
      <div class="bottom">
        <div>
          <div class="label">${esc(labels.cardId)}</div>
          <div class="code" style="color:${style.accent}">${esc(card.cardCode)}</div>
        </div>
        <div class="pass">${esc(labels.pass)}</div>
      </div>
    </div>
  </div>
  <div class="page">
    <div class="card" style="${backBgCss}">
      <div class="stripe"></div>
      <div class="bottom">
        <div>
          <div class="label">${esc(card.businessName)}</div>
          <div class="code" style="color:${style.accent}">${esc(card.cardCode)}</div>
          <div class="pass" style="margin-top:2px;">${esc(labels.scanHint)}</div>
        </div>
        <div class="qr"><img src="${qrDataUrl}" alt="${esc(card.cardCode)}" /></div>
      </div>
    </div>
  </div>`;
}

function openPrintDocument(title: string, bodyHtml: string) {
  const win = window.open('', '_blank', 'width=640,height=480');
  if (!win) return;

  win.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${title}</title>
  <style>
    @page { size: 85.6mm 53.98mm; margin: 0; }
    body { margin: 0; padding: 0; font-family: system-ui, sans-serif; background: #f5f5f5; }
    .page { width: 85.6mm; height: 53.98mm; page-break-after: always; display: flex; justify-content: center; align-items: center; }
    .page:last-child { page-break-after: auto; }
    .card {
      width: 85.6mm; height: 53.98mm; border-radius: 4mm; padding: 5mm; box-sizing: border-box;
      color: #fff; display: flex; flex-direction: column; justify-content: space-between;
      -webkit-print-color-adjust: exact; print-color-adjust: exact;
    }
    .top { display: flex; justify-content: space-between; align-items: flex-start; }
    .tag { font-size: 7pt; letter-spacing: 1.5px; text-transform: uppercase; font-weight: 700; }
    .biz { font-size: 12pt; font-weight: 800; margin-top: 2px; }
    .biz-logo { height: 9mm; width: auto; max-width: 18mm; object-fit: contain; display: block; }
    .biz-monogram { font-size: 10pt; font-weight: 800; letter-spacing: 0.5px; }
    .stripe { height: 6mm; background: rgba(0,0,0,0.55); border-radius: 1mm; }
    .bottom { display: flex; justify-content: space-between; align-items: flex-end; }
    .label { font-size: 6.5pt; text-transform: uppercase; color: rgba(255,255,255,0.75); }
    .code { font-family: monospace; font-size: 10pt; font-weight: 800; letter-spacing: 1.3px; margin-top: 1px; }
    .pass { font-size: 6.5pt; color: rgba(255,255,255,0.75); }
    .qr { background: #fff; padding: 1.5mm; border-radius: 2mm; }
    .qr img { width: 17mm; height: 17mm; display: block; }
    @media print { body { background: none; } }
  </style>
</head>
<body>
  ${bodyHtml}
  <script>window.onload = () => { window.print(); };</script>
</body>
</html>`);
  win.document.close();
}

export function openSingleCardPrintWindow(
  card: PrintableCard & { qrDataUrl: string },
  labels: CardPrintLabels,
) {
  openPrintDocument(card.cardCode, renderPrintablePairHtml(card, card.qrDataUrl, labels));
}

export async function openAllCardsPrintWindow(
  cards: PrintableCard[],
  title: string,
  labels: CardPrintLabels,
) {
  if (cards.length === 0) return;
  const pairs = await Promise.all(
    cards.map(async (card) => {
      const qrDataUrl = await QRCode.toDataURL(card.qrToken, {
        width: 240,
        margin: 1,
        color: { dark: '#101C2C', light: '#FFFFFF' },
      });
      return renderPrintablePairHtml(card, qrDataUrl, labels);
    }),
  );
  openPrintDocument(title, pairs.join('\n'));
}
