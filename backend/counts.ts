import { PrismaClient } from '@prisma/client';

const p = new PrismaClient();

async function main() {
  await p.$connect();
  
  const total = await p.translation.count();
  const amEmpty = await p.translation.count({ where: { am: '' } });
  const omEmpty = await p.translation.count({ where: { om: '' } });
  const soEmpty = await p.translation.count({ where: { so: '' } });
  const amNonEmpty = await p.translation.count({ where: { am: { not: '' } } });
  const omNonEmpty = await p.translation.count({ where: { om: { not: '' } } });
  const soNonEmpty = await p.translation.count({ where: { so: { not: '' } } });
  
  console.log('Total:', total);
  console.log('Amharic empty:', amEmpty);
  console.log('Oromo empty:', omEmpty);
  console.log('Somali empty:', soEmpty);
  console.log('Amharic non-empty:', amNonEmpty);
  console.log('Oromo non-empty:', omNonEmpty);
  console.log('Somali non-empty:', soNonEmpty);
  
  await p.$disconnect();
}

main().catch(e => { console.error(e); process.exit(1); });