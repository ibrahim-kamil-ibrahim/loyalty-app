#!/usr/bin/env node
/**
 * Dry-run report for unclaimed CLIENT accounts older than 24 months with no
 * transactions in the last 24 months.
 *
 * NEVER modifies or deletes any rows. Reads DATABASE_URL from env.
 */
import pg from 'pg';

const { Client } = pg;

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('Set DATABASE_URL to run the dry-run report.');
    process.exit(1);
  }

  const client = new Client({ connectionString: url });
  await client.connect();

  try {
    const res = await client.query(`
      SELECT
        u.id,
        u.created_at,
        u.created_by_business_id,
        COALESCE(SUM(w.balance), 0)::int AS total_balance,
        MAX(t.created_at) AS last_tx_at
      FROM users u
      LEFT JOIN coin_wallets w ON w.customer_id = u.id
      LEFT JOIN transactions t ON t.customer_id = u.id
      WHERE u.role = 'CLIENT'
        AND u.claimed_at IS NULL
        AND u.status = 'ACTIVE'
        AND u.created_at < NOW() - INTERVAL '24 months'
      GROUP BY u.id
      HAVING MAX(t.created_at) IS NULL
          OR MAX(t.created_at) < NOW() - INTERVAL '24 months'
      ORDER BY u.created_at ASC
      LIMIT 500;
    `);

    console.log(`Dry-run: ${res.rowCount} unclaimed account(s) eligible (>= 24 months idle).`);
    for (const row of res.rows) {
      console.log(
        `  id=${row.id} created=${row.created_at.toISOString()} balance=${row.total_balance} lastTx=${row.last_tx_at ? row.last_tx_at.toISOString() : 'none'}`,
      );
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
