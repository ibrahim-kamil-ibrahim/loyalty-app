// Dev seed for the Loyalty Coin Platform.
//
//   npm run db:seed          (from backend/)
//   npm run prisma:seed      (from repo root)
//
// Creates: 1 super admin, the "History Hotel" business + owner, 2 staff,
// 5 services, 3 clients with EARN/REDEEM/EXPIRE/ADJUST transactions, plus the
// business coin rule and client wallets. For a convincing pilot demo it also
// seeds an active multiplier campaign, an active subscription, sample client
// notifications, and one unresolved fraud flag.
//
// DESTRUCTIVE for the tables it seeds — it wipes them first so the script can
// be re-run. audit_logs and otp_codes are left alone (append-only, no FKs).
//
// Seed users share one dev password (see SEED_PASSWORD). Argon2id, same
// algorithm the auth milestone will verify against.

import 'dotenv/config';
import { hash } from '@node-rs/argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';

// Override for a real pilot: SEED_PASSWORD='…' npm run db:seed
const SEED_PASSWORD = process.env.SEED_PASSWORD ?? 'Dev12345!';

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is not set — copy backend/.env.example to backend/.env first.');
}

// Standalone script: Nest's PrismaService does not apply outside the app.
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

type Seed = {
  phone: string;
  email: string | null;
  language: 'EN' | 'AM' | 'OM';
};

const SUPER_ADMIN: Seed = {
  phone: '+251911000001',
  email: 'admin@loyalty.et',
  language: 'EN',
};

const OWNER: Seed = {
  phone: '+251911000002',
  email: 'owner@historyhotel.et',
  language: 'EN',
};

const STAFF: Seed[] = [
  { phone: '+251911000003', email: 'selam@historyhotel.et', language: 'AM' },
  { phone: '+251911000004', email: 'dawit@historyhotel.et', language: 'EN' },
];

const CLIENTS: Seed[] = [
  { phone: '+251911000011', email: null, language: 'AM' },
  { phone: '+251911000012', email: null, language: 'OM' },
  { phone: '+251911000013', email: null, language: 'EN' },
];

// Priced for the business rule 100 ETB = 1 coin (see CoinRule below).
const SERVICES = [
  {
    name: 'Standard Room Night',
    description: 'Comfortable standard room for one night (2,500 ETB).',
    priceCoins: 25,
    stock: null,
  },
  {
    name: 'Deluxe Room Night',
    description: 'Deluxe room with a city view for one night (4,000 ETB).',
    priceCoins: 40,
    stock: 20,
  },
  {
    name: 'Airport Pickup',
    description: 'Private car from Bole International Airport (1,000 ETB).',
    priceCoins: 10,
    stock: null,
  },
  {
    name: 'Breakfast for Two',
    description: 'Full Ethiopian breakfast for two guests (500 ETB).',
    priceCoins: 5,
    stock: 50,
  },
  {
    name: 'Conference Hall (Half Day)',
    description: 'Half-day hall access for up to 40 guests (6,000 ETB).',
    priceCoins: 60,
    stock: 5,
  },
] as const;

async function createUser(
  seed: Seed,
  role: 'SUPER_ADMIN' | 'OWNER' | 'STAFF' | 'CLIENT',
  // Every seed user shares SEED_PASSWORD so any role can sign in.
  passwordHash: string | null,
) {
  return prisma.user.create({
    data: {
      phone: seed.phone,
      email: seed.email,
      passwordHash,
      role,
      language: seed.language,
      status: 'ACTIVE',
    },
  });
}

async function main(): Promise<void> {
  const passwordHash = await hash(SEED_PASSWORD);

  // Wipe seeded tables in FK-safe order so the script is re-runnable.
  await prisma.$transaction([
    prisma.fraudFlag.deleteMany(),
    prisma.transaction.deleteMany(),
    prisma.redemption.deleteMany(),
    prisma.coinWallet.deleteMany(),
    prisma.service.deleteMany(),
    prisma.staff.deleteMany(),
    prisma.coinRule.deleteMany(),
    prisma.campaign.deleteMany(),
    prisma.subscription.deleteMany(),
    prisma.notification.deleteMany(),
    prisma.business.deleteMany(),
    prisma.user.deleteMany(),
  ]);

  // --- people -------------------------------------------------------------
  const superAdmin = await createUser(SUPER_ADMIN, 'SUPER_ADMIN', passwordHash);
  const owner = await createUser(OWNER, 'OWNER', passwordHash);
  const staffUsers = [];
  for (const seed of STAFF) staffUsers.push(await createUser(seed, 'STAFF', passwordHash));
  const clients = [];
  for (const seed of CLIENTS) clients.push(await createUser(seed, 'CLIENT', passwordHash));

  // --- business + coin rule ----------------------------------------------
  const business = await prisma.business.create({
    data: {
      ownerId: owner.id,
      name: 'History Hotel',
      logoUrl: null,
      category: 'Hotel',
      description:
        'A boutique hotel in the heart of Addis Ababa, running the "History Coins" loyalty programme.',
      address: 'Bole Road, near Edna Mall',
      city: 'Addis Ababa',
      status: 'ACTIVE',
    },
  });

  const coinRule = await prisma.coinRule.create({
    data: {
      businessId: business.id,
      etbPerCoin: '100.00', // 100 ETB = 1 coin
      bonusMultiplier: '1.00',
      coinExpiryDays: 365,
      dailyLimitPerCustomer: 10000,
      active: true,
    },
  });

  // --- staff: link each staff user to exactly one business ----------------
  const staffProfiles = [];
  for (const user of staffUsers) {
    staffProfiles.push(
      await prisma.staff.create({ data: { userId: user.id, businessId: business.id, status: 'ACTIVE' } }),
    );
  }

  // --- services -----------------------------------------------------------
  const services = [];
  for (const service of SERVICES) {
    services.push(await prisma.service.create({ data: { businessId: business.id, ...service } }));
  }

  // --- clients' transactions ---------------------------------------------
  // coins are signed: EARN > 0, REDEEM/EXPIRE < 0, ADJUST either.
  const ledger: {
    customerId: string;
    staffId: string | null;
    type: 'EARN' | 'REDEEM' | 'EXPIRE' | 'ADJUST';
    amountEtb: string | null;
    coins: number;
    createdAt: Date;
  }[] = [
    // client 1 — two earns at different staff
    {
      customerId: clients[0].id,
      staffId: staffUsers[0].id,
      type: 'EARN',
      amountEtb: '2000.00',
      coins: 20,
      createdAt: new Date('2026-11-05T10:00:00.000Z'),
    },
    {
      customerId: clients[0].id,
      staffId: staffUsers[1].id,
      type: 'EARN',
      amountEtb: '1000.00',
      coins: 10,
      createdAt: new Date('2026-11-20T14:30:00.000Z'),
    },
    // client 2 — earn then redeem a breakfast
    {
      customerId: clients[1].id,
      staffId: staffUsers[0].id,
      type: 'EARN',
      amountEtb: '3000.00',
      coins: 30,
      createdAt: new Date('2026-11-12T09:15:00.000Z'),
    },
    {
      customerId: clients[1].id,
      staffId: staffUsers[0].id,
      type: 'REDEEM',
      amountEtb: null,
      coins: -25, // Standard Room Night (25 coins) — must never exceed earnings
      createdAt: new Date('2026-11-28T16:00:00.000Z'),
    },
    // client 3 — earn, expire, manual adjust
    {
      customerId: clients[2].id,
      staffId: staffUsers[1].id,
      type: 'EARN',
      amountEtb: '5000.00',
      coins: 50,
      createdAt: new Date('2026-11-15T11:45:00.000Z'),
    },
    {
      customerId: clients[2].id,
      staffId: null,
      type: 'EXPIRE',
      amountEtb: null,
      coins: -5,
      createdAt: new Date('2026-12-01T00:05:00.000Z'),
    },
    {
      customerId: clients[2].id,
      staffId: null,
      type: 'ADJUST',
      amountEtb: null,
      coins: 2,
      createdAt: new Date('2026-12-05T08:30:00.000Z'),
    },
  ];

  for (const row of ledger) {
    await prisma.transaction.create({
      data: {
        type: row.type,
        customerId: row.customerId,
        businessId: business.id,
        staffId: row.staffId,
        amountEtb: row.amountEtb,
        coins: row.coins,
        createdAt: row.createdAt,
      },
    });
  }

  // --- wallets: cache built from the ledger, never typed by hand ---------
  const balances = new Map<string, number>();
  for (const row of ledger) {
    balances.set(row.customerId, (balances.get(row.customerId) ?? 0) + row.coins);
  }
  for (const [customerId, balance] of balances) {
    if (balance < 0) {
      throw new Error(
        `Seed invariant broken: wallet for customer ${customerId} would be ${balance} coins ` +
          '(a customer can never redeem more than they earned).',
      );
    }
    await prisma.coinWallet.create({
      data: { customerId, businessId: business.id, balance },
    });
  }

  // --- demo extras: campaign, subscription, notifications, fraud flag ------
  const now = new Date();
  const day = 24 * 60 * 60 * 1000;

  const campaign = await prisma.campaign.create({
    data: {
      businessId: business.id,
      type: 'MULTIPLIER',
      multiplier: '2.00', // doubles coins during the demo window
      startsAt: new Date(now.getTime() - 2 * day),
      endsAt: new Date(now.getTime() + 12 * day),
      status: 'ACTIVE',
    },
  });

  const subscription = await prisma.subscription.create({
    data: {
      businessId: business.id,
      plan: 'STANDARD',
      startsAt: new Date(now.getTime() - 30 * day),
      endsAt: new Date(now.getTime() + 335 * day),
      status: 'ACTIVE',
    },
  });

  await prisma.notification.createMany({
    data: [
      {
        userId: clients[0].id,
        title: 'Welcome to History Coins',
        body: 'Collect coins at History Hotel and redeem them for rooms, breakfast, and more.',
      },
      {
        userId: clients[0].id,
        title: 'Double coins this week',
        body: 'Every 100 ETB earns 2 History Coins while the weekend campaign is active.',
      },
      {
        userId: clients[1].id,
        title: 'Redemption confirmed',
        body: 'Your Standard Room Night redemption went through. Enjoy your stay!',
        read: true,
      },
    ],
  });

  await prisma.fraudFlag.create({
    data: {
      businessId: business.id,
      customerId: clients[2].id,
      staffId: staffUsers[1].id,
      type: 'HIGH_EARN_AMOUNT',
      metadata: { amountEtb: 5000, threshold: 3000 },
    },
  });

  // --- report -------------------------------------------------------------
  const earned = ledger.filter((row) => row.type === 'EARN');
  console.log('\nSeed complete');
  console.log(`  password for owner + super admin: ${SEED_PASSWORD} (staff/clients use phone OTP)`);
  console.log(`  super admin   ${SUPER_ADMIN.phone}`);
  console.log(`  owner         ${OWNER.phone}  (${business.name})`);
  console.log(`  staff         ${STAFF.map((s) => s.phone).join(', ')}  (${staffProfiles.length} linked to the business)`);
  console.log(`  clients       ${CLIENTS.map((c) => c.phone).join(', ')}`);
  console.log(`  services      ${services.length}`);
  console.log(`  coin rule     ${coinRule.etbPerCoin} ETB = 1 coin, x${coinRule.bonusMultiplier}`);
  console.log(`  transactions  ${ledger.length} (${earned.length} EARN, ${ledger.length - earned.length} other)`);
  console.log(
    `  earned        ${earned.reduce((sum, row) => sum + row.coins, 0)} coins for ` +
      `${earned.reduce((sum, row) => sum + Number(row.amountEtb ?? 0), 0)} ETB`,
  );
  console.log(`  campaign      ACTIVE x${campaign.multiplier} until ${campaign.endsAt.toISOString().slice(0, 10)}`);
  console.log(`  subscription  ${subscription.plan} until ${subscription.endsAt.toISOString().slice(0, 10)}`);
  console.log('  notifications 3 seeded · fraud flags 1 open (for the admin Fraud Monitor)');
  for (const client of clients) {
    console.log(`  wallet        ${client.phone} = ${balances.get(client.id)} coins`);
  }
  console.log('');
}

async function run(): Promise<void> {
  try {
    await main();
  } finally {
    await prisma.$disconnect();
  }
}

await run();
