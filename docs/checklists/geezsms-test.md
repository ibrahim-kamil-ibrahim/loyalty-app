# GeezSMS — one-shot live test

Purpose: prove the GeezSMS gateway really delivers from the production host,
once. Everything else (unit tests, console provider) already covers the code
path; this is only about the live provider, the IP allowlist and the token.

## Hard rules

1. **Never touch the GeezSMS IP allowlist.** The account only accepts its
   whitelisted source IP (visible in the GeezSMS dashboard — the current
   value is not stored in this repo). Do not add, remove or change any
   IP — if the send fails with an IP error, stop and escalate instead.
2. **The token lives only in env** (`.env.prod`, chmod 600). Never paste it
   into chat, tickets, logs or git.
3. **Exactly one live recipient** — the single phone number authorized for
   testing. No broadcasts, no bulk sends, no second number.
4. **`SMS_ENABLED=true` only for the test window.** Flip it on, send, verify,
   flip it back off (or to the value the pilot launch plan uses).

## Preconditions

- [ ] `.env.prod` has `SMS_PROVIDER=geezsms`, `GEEZSMS_TOKEN`,
      `GEEZSMS_SENDER=OneCo` (approved sender), optional
      `GEEZSMS_SHORTCODE_ID`. File is `chmod 600`, not in git.
- [ ] The test number is **authorized/whitelisted in the GeezSMS dashboard**
      and is the only live recipient.
- [ ] The VPS outbound IP is unchanged (nothing re-provisioned the host —
      the allowlist must not be edited to compensate).

## Steps (operator runs these on the VPS, in `/opt/loyalty`)

```bash
cd /opt/loyalty

# 1. Enable SMS for the test window.
#    In .env.prod set:  SMS_ENABLED=true   (SMS_PROVIDER stays geezsms)

# 2. Recreate the backend so it picks up the flag.
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d backend

# 3. Send ONE message to the authorized number. The OTP request always returns
#    the same body whether or not the number exists (no user enumeration).
curl -fsS -X POST https://<domain>/api/v1/auth/otp/request \
  -H 'Content-Type: application/json' \
  -d '{"phone":"+251XXXXXXXXX"}'

# 4. Confirm delivery in the logs: one attempt, masked phone, token redacted.
docker compose -f docker-compose.prod.yml logs --tail 100 backend | grep -i sms
```

- [ ] The test phone received exactly one SMS within ~30 s.
- [ ] Logs show `status=sent` (or `chunks=1`) with a **masked** phone number
      and no token in the URL.
- [ ] Optional second message, still to the **same** number: award coins to
      that customer from a staff phone — the coin-earned notification mirrors
      over SMS through the identical `sendSMS` path. Skip this if one message
      is enough.

```bash
# 5. Revert IMMEDIATELY after verification.
#    In .env.prod set:  SMS_ENABLED=false
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d backend

# 6. Confirm the gateway is off: the next attempt logs status=skipped
#    reason=disabled (or simply no new SMS leaves the host).
docker compose -f docker-compose.prod.yml logs --tail 50 backend | grep -i sms
```

- [ ] `SMS_ENABLED=false` restored in `.env.prod`.
- [ ] Backend recreated and healthy (`docker compose ... ps`).
- [ ] Allowlist still untouched (rule 1).

## Failure modes

| Symptom | Likely cause | Action |
| --- | --- | --- |
| `GeezSMS failed (HTTP 4xx)` with an IP error | Source IP not allowlisted | **Do not edit the allowlist.** Escalate to the account owner. |
| `GeezSMS request failed` / timeout | Network or gateway outage | Retry once later; SMS is best-effort, the business action must still succeed. |
| `status=skipped reason=disabled` | `SMS_ENABLED` not `true` | Expected outside the test window — check the flag and that the backend was recreated. |
| `Invalid Ethiopian phone number` | Bad/short number | Use the authorized recipient in full international format. |
| Message split into `chunks=2/2` | Long text | Normal: notifications are chunked; verify both parts arrive. |

## Afaan Oromoo gabaabaa

Meesshaan tokkuma qofaaf guunna: IP allowlist hin jijjiirin, token env qofatti kaa'i,
SMS_ENABLED=true yeroo meesshaa qofa, ergaa tokko qofa ergi, booda false dhaabi.
