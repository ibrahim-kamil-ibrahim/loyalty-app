import { PrismaClient } from './src/generated/prisma/client.js';
import * as fs from 'fs';
import * as path from 'path';

const prisma = new PrismaClient();

const WEB_MESSAGES_DIR = path.resolve('web/messages');
const MOBILE_L10N_DIR = path.resolve('mobile/lib/l10n');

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

      if (value === null && lang !== 'en') {
        const enWeb = await readWebMessages('en');
        value = enWeb[key] || '';
      }
      if (value === null && lang !== 'en') {
        const enMobile = await readMobileArb('en');
        value = enMobile[key] || '';
      }

      values[lang] = value || '';
    }

    await prisma.translation.upsert({
      where: { key },
      update: false,
      create: {
        key,
        ...values,
        source: `imported-${new Date().toISOString()}`,
      },
    });
  }

  console.log('Import complete. No admin edits were overwritten (ON CONFLICT DO NOTHING).');
}

importTranslations()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());