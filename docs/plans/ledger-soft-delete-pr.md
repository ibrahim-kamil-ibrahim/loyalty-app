# PR Draft — Replace `adminRemove` hard-deletes with soft-delete/archive

**Status:** Draft plan for a separate clean PR based on `57498ec` (or current `main` after the `Language.SO` migration PR). Do not mix with unrelated local translation WIP.

## Problem

`backend/src/businesses/businesses.service.ts` (`adminRemove`, lines ~127–157) hard-deletes `redemption` and `transaction` rows for a business before deleting the business:

```ts
const redemptions = await tx.redemption.deleteMany({ where: { businessId } });
const transactions = await tx.transaction.deleteMany({ where: { businessId } });
await tx.business.delete({ where: { id: businessId } });
```

This directly contradicts the schema invariant in `backend/prisma/schema.prisma`:

> `transactions` is append-only. Corrections are new ADJUST entries, never UPDATE/DELETE.

Impact: a SUPER_ADMIN action permanently destroys ledger/accounting and audit history; there is no DB-level guard preventing transaction modification/deletion. Production ledger currently reconciles (`balance = SUM(transactions.coins)`), so this is a guardrail gap rather than a current data mismatch.

## Proposed design (soft-delete/archive)

1. **Database/model**
   - Add `deletedAt DateTime? @map("deleted_at")` and optional `deletedById String?` to `Business` in `backend/prisma/schema.prisma` (or use existing status plus `deletedAt`; verify `BusinessStatus` doesn't already have `DELETED`).
   - Add migration `..._add_business_soft_delete/migration.sql` with `ALTER TABLE "businesses" ADD COLUMN "deleted_at" TIMESTAMP(3), ADD COLUMN "deleted_by_id" UUID;` (optional FK to `users` with `ON DELETE SET NULL`).
   - Keep `transactions`, `redemptions`, `coin_wallets` rows untouched. Do not add cascades that delete ledger rows.
   - Optionally add PostgreSQL trigger/permissions to reject `UPDATE`/`DELETE` on `transactions` (separate migration/PR or same hardening PR); at minimum add a DB trigger rejecting deletes if policy permits.

2. **Service behavior**
   - Rename/replace `BusinessesService.adminRemove()` with `adminArchive()` (or keep route method name as deprecated alias delegating to archive) in `backend/src/businesses/businesses.service.ts`.
   - Inside a transaction: verify business exists, set `deletedAt = now()`, `deletedById = admin.sub`, set `status = 'SUSPENDED'` (or `DELETED` if enum expanded — requires enum migration), write audit log action `business.archived` with metadata `{ name, priorStatus }` but never delete ledger/redemption rows.
   - Update `AdminBusinessesController` (`backend/src/businesses/admin-businesses.controller.ts:72`) endpoint semantics/OpenAPI; consider changing `DELETE /admin/businesses/:id` to archive for compatibility, plus introduce `POST /admin/businesses/:id/archive` clearly documented.
   - Exclude archived businesses from active lists/reports/tenant lookups via `where: { deletedAt: null }` in business list, public/owner queries, `TenancyService`, coin engine validation, reports, and subscription jobs. Decide explicitly how historical ledger/report views expose archived business data (read-only historical visibility preferred).
   - Audit action rename: `business.deleted` → `business.archived` (or record both `action: 'business.archived', metadata: { legacyAction: 'business.deleted' }` if log consumers depend on it).
   - Ensure `Owner`/`Staff` auth and `TenantGuard` treat archived businesses as inaccessible for new operations (403/404) while preserving historical owner read access only if product requires it.

3. **Data backfill / compatibility**
   - Existing businesses with `deletedAt IS NULL` remain active; no destructive backfill.
   - If any business was already hard-deleted historically, do not reconstruct ledger rows; document that pre-existing deletion cannot be undone.
   - Update any admin UI (`web/app/[locale]/admin/businesses/...`) to say “Archive business” instead of delete; confirmation copy must state historical ledger is retained. Change generated OpenAPI types if schema/operation changes (`web/openapi/loyalty-api.json`, `web/lib/api/schema.d.ts` if regenerated in PR).

4. **Tests**
   - Extend `backend/src/businesses/businesses.service.spec.ts`:
     - archive sets `deletedAt`/`deletedById`, does not call `redemption.deleteMany`/`transaction.deleteMany`/`business.delete`;
     - transaction rollback on failure;
     - audit entry `business.archived` has no destructive counts;
     - `adminRemove` alias delegates to archive (if kept).
   - Add integration/DB test asserting counts of `transactions` and `redemptions` unchanged after archive and ledger reconciliation still passes.
   - Add guard tests: archived business excluded from owner/staff access and reports; historical admin lookup behavior as specified.
   - Add DB migration test via scratch database (backup/restore drill) verifying `deleted_at` column and old rows untouched.

5. **Rollout / rollback**
   - Backup requirement: fresh verified `pg_dump -Fc` mode 600 before migration.
   - Deploy migration via `prisma migrate deploy`; deploy backend/API + web UI.
   - Rollback: code revert is safe because new column is additive; avoid dropping column in emergency rollback. Archived rows remain present; unarchive manually via SQL only with audit/approval if needed (document exact statement, never delete ledger).

6. **Acceptance criteria**
   - No code path deletes rows from `transactions` or `redemptions`.
   - `adminRemove`/archive endpoint leaves transaction/redemption counts unchanged and keeps `balance = SUM(transactions.coins)`.
   - Audit log records actor, business, timestamp and reason; archived businesses are hidden from active flows but ledger rows remain queryable for accounting.
