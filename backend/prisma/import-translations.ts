// Dev translation import — run with: npx tsx backend/prisma/import-translations.ts
// Idempotent: ON CONFLICT (key) DO NOTHING — re-running never overwrites admin edits.
import 'dotenv/config';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { PrismaPg } from '@prisma/adapter-pg';
import * as fs from 'fs';
import * as path from 'path';

const REPO_ROOT = 'C:\\Users\\Administrator\\Desktop\\Loyalty';
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

const WEB_MESSAGES_DIR = path.join(REPO_ROOT, 'web/messages');
const MOBILE_L10N_DIR = path.join(REPO_ROOT, 'mobile/lib/l10n');

async function readWebMessages(lang) {
  const file = path.join(WEB_MESSAGES_DIR, `${lang}.json`);
  const m = JSON.parse(fs.readFileSync(file, 'utf8'));
  const entries = {};
  function flatten(obj, prefix = '') {
    for (const [k, v] of Object.entries(obj)) {
      const key = prefix ? `${prefix}.${k}` : k;
      if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
        flatten(v, key);
      } else {
        entries[key] = v;
      }
    }
  }
  flatten(m);
  return entries;
}

async function readMobileArb(lang) {
  const file = path.join(MOBILE_L10N_DIR, `app_${lang}.arb`);
  const content = fs.readFileSync(file, 'utf8');
  const entries = {};
  const matches = content.match(/"([^"]+)"\s*:\s*"((?:[^"\\]|\\.)*)"/g);
  if (matches) {
    for (const m of matches) {
      const [full, key, value] = m.match(/"([^"]+)"\s*:\s*"((?:[^"\\]|\\.)*)"$/);
      if (key && value) entries[key] = value.replace(/\\n/g, '\n');
    }
  }
  return entries;
}

async function importTranslations() {
  const langs = ['en', 'am', 'om', 'so'];

  const allKeys = new Set();

  for (const lang of ['en', 'am', 'om', 'so']) {
    const entries = await readWebMessages(lang);
    for (const k of Object.keys(entries)) allKeys.add(k);
  }

  for (const lang of ['en', 'am', 'om', 'so']) {
    const entries = await readMobileArb(lang);
    for (const k of Object.keys(entries)) allKeys.add(k);
  }

  console.log(`Found ${allKeys.size} unique translation keys`);

  for (const key of allKeys) {
    // Gather raw values from each source (no fallback to English)
    const values = {};
    for (const lang of langs) {
      let value = null;

      const webEntries = await readWebMessages(lang);
      if (webEntries[key] !== undefined) {
        value = webEntries[key];
      } else {
        const mobileEntries = await readMobileArb(lang);
        if (mobileEntries[key] !== undefined) {
          value = mobileEntries[key];
        }
      }

      // Store empty string if missing — NEVER fall back to English
      // (English is the "source of truth" only for the `en` column)
      values[lang] = value !== null ? value : '';
    }

    // Idempotent upsert: create if new, do nothing (no-op update) if exists
    await prisma.translation.upsert({
      where: { key },
      create: {
        key,
        ...values,
        source: `imported-${new Date().toISOString()}`,
      },
      update: {}, // no-op on conflict — preserves admin edits
    });
  }

  console.log('Import complete. Untranslated languages are empty (fall back to English).');
}

importTranslations()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());