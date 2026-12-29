// SUPER_ADMIN role assignment — NO auto-promotion path exists.
// The role is assigned exclusively at user creation time in the seed script.
// No API endpoint, UI control, or role-transfer mechanism exists.
// Users with any role (CLIENT/STAFF/OWNER) can never gain SUPER_ADMIN privileges.
//
// Assignment points:
//
// 1. backend/prisma/seed.ts line 41-45: SUPER_ADMIN created with:
//      phone: '+251911000001',
//      email: 'admin@loyalty.et',
//      language: 'EN'
//    Role is set via: prisma.user.create({ data: { ..., role, ... } })
//
// 2. Auth check — web (admin login):
//    if (me.role === 'SUPER_ADMIN') router.replace('/admin')
//
// 3. Auth check — mobile (language screen is open to all,
//    but only SUPER_ADMIN can access /admin/* routes via the
//    SUPER_ADMIN_GUARD Nest guard)
//
// How a user becomes SUPER_ADMIN:
//   — Run: SEED_PASSWORD='password' npm run db:seed
//   — Or manually insert into the "users" table with role='SUPER_ADMIN'
//   — Never via the API or admin UI
//
// Revocation:
//   — The role field on the users table can be modified directly
//     in the database, but there is no API endpoint for it.
//   — After modification, a restart/reload of the API may be needed
//     for the change to take effect (JWTs are issued on login).