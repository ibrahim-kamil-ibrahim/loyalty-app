# Staff / Cashier — quick guide (mobile app)

Who this is for: front-desk staff who award coins and redeem services.

## Sign in

1. Open the **Loyalty** app.
2. Enter your phone number (the one your owner registered for you), for example
   `+251911000003`.
3. Tap **Send code**, then type the 6-digit code you receive.
4. The app opens in **Staff mode** automatically because your account is STAFF.

The pilot seed staff numbers are `+251911000003` and `+251911000004`. In local
development the code is printed in the API log as `[dev SMS]`.

## Award coins (EARN) — target: under 10 seconds

1. Tap **New sale** (or the big scan button).
2. Scan the customer's QR code, or type their phone number if the camera fails.
3. Enter the **amount in ETB** the customer paid. The app shows the coins they
   will get (including any active campaign multiplier).
4. Tap **Award**. Wait for the green check and the sound/vibration.
5. Done. Tell the customer how many coins they received.

Large buttons, little text: the screen is designed for a busy counter.

### If the internet is down

- The award is saved on the phone and shown with a **pending sync** badge.
- Keep serving customers. The app sends queued awards automatically when the
  connection returns.
- Do **not** uninstall the app or sign out while the badge is showing.
- Ask the customer to open the app later to see the coins arrive.

## Redeem a service

Redemption **needs internet** — the app will tell you clearly if it is offline.
This is deliberate: coins must never be spent twice.

1. The customer requests a service in their app and shows a **short code**
   (valid for 5 minutes).
2. In staff mode tap **Redeem**, then scan or type the code.
3. Check the service name and coin price on screen.
4. Tap **Confirm**. Coins are deducted only now.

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

Lakkoofsa bilbilaatiin seeni, ergaa OTP fudhadhu, appiin ofumaan gara
haala hojjettootti si galcha. Maamila QR iskaanii yookaan lakkoofsa bilbilaa
galchiitii, maallaqa ETB galchi, booda **Award** tuqi. Yeroo interneetii
dhaabbatu, kooyiniin bilbila irratti taa'a; yeroo interneetii deebitu
ofumaan ergama (badge **pending sync** ilaali). Redemption garuu interneetii
barbaachisa: koodii maamilii fudhadhu, tajaajila mirkaneessi, booda
**Confirm** tuqi. Koodiin daqiiqaa shan booda hin fayyadu. Hojii yeroo
xumurtu **History** ilaali. Seensa kee namni biraa hin fayyadamne.
