const {PrismaClient} = require('@prisma/client');
const p = new PrismaClient();
p.$connect().then(async () => {
  const t = await p.translation.count();
  const a = await p.translation.count({where: {am: ''}});
  const o = await p.translation.count({where: {om: ''}});
  const s = await p.translation.count({where: {so: ''}});
  console.log('Total:', t, 'AmEmpty:', a, 'OmEmpty:', o, 'SoEmpty:', s);
  const a2 = await p.translation.count({where: {am: {not: ''}}});
  const o2 = await p.translation.count({where: {om: {not: ''}}});
  const s2 = await p.translation.count({where: {so: {not: ''}}});
  console.log('NonEmpty:', a2, o2, s2);
  await p.$disconnect();
}).catch(e => console.error(e));