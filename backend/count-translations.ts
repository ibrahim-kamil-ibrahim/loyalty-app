import { PrismaClient } from '@prisma/client';

const p = new PrismaClient();

async function main() {
  const emptyAm = await p.$queryRaw`SELECT COUNT(*) as cnt FROM "translations" WHERE "am" = ''`;
  const emptyOm = await p.$queryRaw`SELECT COUNT(*) as cnt FROM "translations" WHERE "om" = ''`;
  const emptySo = await p.$queryRaw`SELECT COUNT(*) as cnt FROM "translations" WHERE "so" = ''`;
  const total = await p.$queryRaw`SELECT COUNT(*) as cnt FROM "translations"`;

  console.log('Total translation rows:', total[0].cnt.toString());
  console.log('Amharic empty (am = ""):', emptyAm[0].cnt.toString());
  console.log('Oromo empty (om = ""):', emptyOm[0].cnt.toString());
  console.log('Somali empty (so = ""):', emptySo[0].cnt.toString());
  console.log('Has am value:', (total[0].cnt - emptyAm[0].cnt).toString());
  console.log('Has om value:', (total[0].cnt - emptyOm[0].cnt).toString());
  console.log('Has so value:', (total[0].cnt - emptySo[0].cnt).toString());

  // Check how many have non-empty am/om/so
  const withAny = await p.$queryRaw`
    SELECT COUNT(*) as cnt FROM "translations" 
    WHERE "am" != '' OR "om" != '' OR "so" != ''
  `;
  console.log('With any non-en translation:', withAny[0].cnt.toString());

  // Check how many have English in non-en fields (these should be cleared)
  const withEnInAm = await p.$queryRaw`SELECT COUNT(*) as cnt FROM "translations" WHERE "am" = "en"`;
  console.log('Has English in am field:', withEnInAm[0].cnt.toString());

  const withEnInOm = await p.$queryRaw`SELECT COUNT(*) as cnt FROM "translations" WHERE "om" = "en"`;
  console.log('Has English in om field:', withEnInOm[0].cnt.toString());

  const withEnInSo = await p.$queryRaw`SELECT COUNT(*) as cnt FROM "translations" WHERE "so" = "en"`;
  console.log('Has English in so field:', withEnInSo[0].cnt.toString());

  await p.$disconnect();
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});