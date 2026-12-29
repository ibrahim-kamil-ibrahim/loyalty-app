const { PrismaClient } = require('@prisma/client');
const p = new PrismaClient();
p.$queryRaw`SELECT COUNT(*) FROM "translations"`.then(r => {
  console.log('Translation rows:', r[0].count);
  process.exit(0);
}).catch(e => {
  console.error(e);
  process.exit(1);
});