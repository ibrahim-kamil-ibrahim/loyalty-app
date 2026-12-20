# Pilot checklist — History Hotel

Use this for the pilot launch and the first weeks. Tick items off, add dates and
names. The goal is a boring, observable launch: every failure noticed before a
customer reports it.

Related: [`docs/guides/`](./guides/) for role training and
[`docs/android-release.md`](./android-release.md) for the mobile build.

---

## 0. Two weeks before launch

- [ ] Production host ready: 2 vCPU / 4 GB RAM / 40 GB SSD, Ubuntu 22.04+,
      Docker Engine + Compose installed.
- [ ] DNS `A` record for the pilot domain points at the host; ports 80/443 open.
- [ ] `.env.prod` filled: strong `POSTGRES_PASSWORD`, `JWT_ACCESS_SECRET`,
      `JWT_REFRESH_SECRET`, `CLIENT_QR_SECRET` (`openssl rand -hex 32`).
- [ ] SMS gateway configured (`SMS_PROVIDER=geezsms`, `SMS_ENABLED=true`,
      `GEEZSMS_TOKEN`/`GEEZSMS_SENDER=OneCo`/`GEEZSMS_SHORTCODE_ID=1525`) and one
      live test sent from the production host — coin and redemption
      notifications (and the legacy OTP endpoints) need it. The GeezSMS account
      only accepts whitelisted IPs. Procedure + hard rules:
      [`checklists/geezsms-test.md`](./checklists/geezsms-test.md).
- [ ] Staff and client demo accounts have passwords (seed accounts share
      `SEED_PASSWORD`); the mobile app signs in with phone + password.
- [ ] Firebase project ready if push is in scope: Android app
      `et.loyalty.loyalty` registered, `FCM_SERVICE_ACCOUNT_JSON` +
      `FCM_PROJECT_ID` in `.env.prod`, FCM dart-defines at build time — see
      [`fcm.md`](./fcm.md); APNs not needed for an Android-only pilot.
- [ ] Seed/demo data reviewed; demo accounts use non-production passwords.
- [ ] Staff trained with [`docs/guides/staff.md`](./guides/staff.md); owner with
      [`docs/guides/owner.md`](./guides/owner.md).
- [ ] Backups scheduled and **one restore rehearsed** on a scratch database.
- [ ] Mobile release candidate installed on at least 2 real staff phones and
      2 customer phones.

## 1. Launch day

- [ ] `docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build`.
- [ ] `docker compose ... ps` shows postgres, backend, web, nginx healthy.
- [ ] `curl -fsS https://<domain>/api/v1/health` → `{"status":"ok","db":"up"}`.
- [ ] `https://<domain>/en` loads; `/en/admin/login` and `/en/owner/login` work.
- [ ] Certificate issued; HTTP redirects to HTTPS.
- [ ] One full rehearsal on production: owner adds a service → staff earns →
      client redeems → owner report shows the rows (mirror of
      `backend/test/pilot.e2e-spec.ts`).
- [ ] Audit log contains the rehearsal actions.
- [ ] First manual backup completes: `docker compose exec backend …` or run
      `npm run db:backup` against the production URL from a trusted machine.

## 2. Monitoring (set up on launch day)

Minimum viable monitoring — all free or cheap:

- [ ] **Uptime check** every minute on `https://<domain>/api/v1/health`
      (UptimeRobot / Better Stack / healthchecks.io). Alert by email + SMS to
      the on-call person.
- [ ] **TLS expiry**: Let's Encrypt renews via the `certbot` service. Alert if
      the cert has < 14 days left (`openssl s_client -connect <domain>:443`).
- [ ] **Disk space** alert at 80% (the Postgres volume and uploads grow).
- [ ] **Container restart** alert: `docker compose ps` should stay `Up`; wire
      `docker events` or the host's monitoring to notify on restarts.
- [ ] **Daily backup presence** check: the newest file in `backups/` is < 26 h
      old. Alert if not.
- [ ] **Log access**: `docker compose logs -f backend web nginx`. Keep 14 days.
- [ ] **Rate-limit / auth spikes**: watch 429s on `/auth/otp/request` and
      `/auth/login`; a spike usually means abuse or an SMS loop.

### Sentry (error tracking)

Not wired into the code yet — add it before launch if the pilot has real users:

1. Create one Sentry project per surface, or one project with environments:
   `loyalty-api`, `loyalty-web`, `loyalty-mobile`.
2. Backend: add `@sentry/nestjs`, initialise in `main.ts` with
   `SENTRY_DSN`, and set `tracesSampleRate` around `0.1`. Pass the DSN through
   `backend` environment in `docker-compose.prod.yml`; never commit it.
3. Web: add `@sentry/nextjs`, run its setup wizard, and set
   `NEXT_PUBLIC_SENTRY_DSN` as a **build arg** (public values are baked in).
4. Mobile: add `sentry_flutter`, initialise in `main.dart`, and pass
   `--dart-define=SENTRY_DSN=…` at build time.
5. Alert rules: new issue, error rate > 1% over 5 min, and any
   `PrismaClientKnownRequestError` in production.
6. Scrub PII: disable request bodies, mask phone numbers, and never send JWTs.
7. Verify by triggering one test error per surface and watching it arrive.

## 3. Weekly metrics (every Monday)

Pull from **Super Admin → Reports** and **Owner → Reports** (CSV), plus the DB.

| Metric | Source | Healthy signal |
| --- | --- | --- |
| Active businesses | `/admin/stats` | 1 (pilot) and `ACTIVE` |
| New customers | `/admin/customers` | growing week over week |
| Coins issued (ETB influenced) | owner report CSV | matches staff activity |
| Coins redeemed | owner report CSV | non-zero by week 2 |
| Redemption rate | redeemed ÷ issued (cohort) | 5–25% early; watch trend, not absolute |
| Repeat customers | ≥2 earns in 30 days | rising |
| Pending-sync backlog | staff app badges / API logs | drains within minutes of reconnect |
| Fraud flags | `/admin/fraud` | reviewed within 24 h |
| API 5xx rate | Sentry / nginx logs | < 0.5% of requests |
| p95 API latency | Sentry / nginx | < 500 ms |
| DB size + disk | host metrics | < 70% disk |
| Backup age | `backups/` | < 26 h |

Write the numbers in a shared sheet with the week number. Compare with the
previous week and note one action for the next week.

## 4. Support and escalation

- [ ] One named on-call person per week, with a phone number staff can call.
- [ ] Known-issue script for staff: offline earns are queued; redemption needs
      internet; expired codes are normal; never share logins.
- [ ] Owner can reset a staff password from **Staff** without engineering.
- [ ] Major incident rule: if coins are wrong or data is at risk, **stop
      writes** (pause the business via Super Admin), take a backup, then
      investigate. Never “fix” the ledger by hand without a transaction.
- [ ] Post-incident: one paragraph in the pilot log — what happened, impact,
      fix, follow-up.

## 5. End of pilot — go / no-go

- [ ] 4 consecutive weeks of metrics collected.
- [ ] No unresolved P1 incidents; every P2 has an owner and a date.
- [ ] Backup restore tested in the last 30 days.
- [ ] Staff earn flow measured under 10 seconds in the field.
- [ ] Amharic and Afaan Oromoo reviewed by a native speaker (translations are
      currently drafts) — work through
      [`checklists/translations-am-om.csv`](./checklists/translations-am-om.csv)
      (all 209 strings, en/am/om side by side, reviewer-notes column).
- [ ] Security review items closed; secrets rotated away from dev values.
- [ ] Decision recorded: continue, extend with fixes, or stop.

## Afaan Oromoo gabaabaa

Pilootiin dura: saarvarii, DNS, eegumsa daataa, SMS fayyadamaa, leenjii
hojjettootaa fi maamiltootaa qopheessi. Guyyaa jalqabaa: tajaajilli hundi
hojjachuu isaa mirkaneessi, sochii tokko guutuu hojjedhuu, baakapii
fudhadhu. Torban torbaniin: maamila haaraa, kooyinii kennamuu fi
fayyadamuu, rakkoo (fraud), dogoggora API fi baakapii ilaali. Yeroo rakkoo
guddaa uumamu: daldala dhaabi, baakapii fudhadhu, sanbataa booda qorannoo
godhi. Waggaa tokkoof gabaasa fi murtee qabsiisi.
