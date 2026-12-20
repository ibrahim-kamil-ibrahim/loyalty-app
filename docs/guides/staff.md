# Staff / Cashier — quick guide (mobile app)

Who this is for: front-desk staff who award coins and redeem services.

## Sign in

1. Open the **Loyalty** app.
2. Enter your phone number (the one your owner registered for you), for example
   `+251911000003`, and your password.
3. Tap **Sign in**.
4. The app opens in **Staff mode** automatically because your account is STAFF.

The pilot seed staff numbers are `+251911000003` and `+251911000004`; every
seed account uses the seed password (`Dev12345!` by default). Your owner can
reset your password from the Staff page if you forget it.

## Award coins (EARN) — target: under 10 seconds

1. Tap **New sale** (or the big scan button).
2. Scan the customer's QR code, **or** tap **Enter phone number instead**
   (works for customers without the app, and works offline too — if the phone
   is new, an unclaimed account is created on sync and the customer receives a
   welcome SMS unless they opted out). Note: customers may have no name, so the
   **phone number is the identifier**.
3. Enter the **amount in ETB** the customer paid. The app shows the coins they
   will get (including any active campaign multiplier), already reflecting your
   owner's earn limits. If the amount is **below the minimum purchase**, the app
   says so and does **not** award — take a larger sale or explain to the
   customer.
4. Tap **Award**. Wait for the green check and the sound/vibration. If the
   customer's wallet just reached the business's activation threshold, the
   screen highlights **"Customer unlocked redeeming!"**. If a limit
   reduced the award, the screen says **"(limit reached)"** — tell the customer
   the coins they actually received. If the server rejects the earn (for example
   the customer's wallet is full or they hit the daily limit), a clear reason is
   shown and no coins are given.
5. Done. Tell the customer how many coins they received.

Large buttons, little text: the screen is designed for a busy counter.

### If the internet is down

- The award is saved on the phone and shown with a **pending sync** badge.
- Keep serving customers. The app sends queued awards automatically when the
  connection returns.
- If the server later **rejects** a queued award (for example the customer hit a
  coin limit while you were offline), it does **not** disappear: it appears
  under **"Recently rejected"** on the home screen with the amount and the
  reason. Tell the customer, then dismiss it.
- If a synced offline award unlocked redeeming for a customer, it appears under
  **"Unlocked by synced earns"** on the home screen.
- Do **not** uninstall the app or sign out while the badge is showing.
- Ask the customer to open the app later to see the coins arrive.

## Redeem a service

Redemption **needs internet** — the app will tell you clearly if it is offline.
This is deliberate: coins must never be spent twice.

1. **With the app:** The customer requests a service in their app and shows a
   **short code** (valid for 5 minutes). Tap **Redeem**, scan or type the code,
   check the service and wallet status, then tap **Confirm**.
2. **Customer has no app:** Tap **Redeem → Customer has no app (redeem by phone)**.
   Enter their phone number, pick the service, and tap **Send confirmation code**
   (sends a 6-digit SMS OTP to the customer). Ask the customer for the code,
   enter it, and tap **Confirm redemption**. Coins are deducted only on confirm.

If the code has expired, ask the customer to request a new one.

## Shift history

Open **History** to see every award and redemption from this device, including
items still waiting to sync. This is your end-of-shift record.

## Things to remember

- **Never share your login.** Every action is recorded under your account.
- **Always check the amount** before tapping Award — coins cannot be edited
  afterwards, only adjusted by the owner with an audit note.
- **Scan the customer's own code.** Do not type a phone number you were not
  shown.
- If something looks wrong (huge amount, repeated scans), tell the owner.

## Afaan Oromoo gabaabaa

Lakkoofsa bilbila fi jecha darbii keetiin seeni; appiin ofumaan gara
haala hojjettootti si galcha. Maamila QR iskaanii yookaan lakkoofsa bilbilaa
galchiitii, maallaqa ETB galchi, booda **Award** tuqi. Yeroo interneetii
dhaabbatu, kooyiniin bilbila irratti taa'a; yeroo interneetii deebitu
ofumaan ergama (badge **pending sync** ilaali). Redemption garuu interneetii
barbaachisa: koodii maamilii fudhadhu, tajaajila mirkaneessi, booda
**Confirm** tuqi. Koodiin daqiiqaa shan booda hin fayyadu. Hojii yeroo
xumurtu **History** ilaali. Seensa kee namni biraa hin fayyadamne.
