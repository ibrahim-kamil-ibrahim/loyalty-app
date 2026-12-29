const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  await prisma.$connect();
  
  // Get sample keys from the translations table
  const rows = await prisma.translation.findMany({
    take: 20,
    orderBy: { key: 'asc' }
  });
  
  console.log('Sample keys from translations table (first 20):');
  rows.forEach(r => console.log(`  ${r.key}`));
  
  console.log(`\nTotal rows: ${await prisma.translation.count()}`);
  
  // Check distinct key prefixes
  const prefixes = new Set();
  rows.forEach(r => {
    const parts = r.key.split('.');
    if (parts.length > 0) {
      prefixes.add(parts[0]);
    }
  });
  
  console.log('\nKey prefixes found:');
  prefixes.forEach(p => console.log(`  ${p}`));
  
  await prisma.$disconnect();
}

main().catch(e => { console.error(e); process.exit(1); });