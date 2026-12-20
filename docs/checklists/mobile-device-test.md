# Real-device mobile test checklist

Widget tests cover navigation, forms and the delete-account dialog — but not
the camera, the torch, haptics, or the offline queue. Run this on **real
phones** (pilot target: ≥ 2 staff phones + 2 customer phones) before handing
devices out. Install a fresh build from
[`../android-release.md`](../android-release.md) (release APK, production API).

Tick every box; note the device model + Android version next to any failure.

## 1. Install and basics

- [ ] APK installs over an older version without data loss (upgrade path).
- [ ] Version name/code match `mobile/pubspec.yaml` (Settings → App info).
- [ ] First launch: language picker (English / አማርኛ / Afaan Oromoo) renders
      Amharic and Afaan Oromoo correctly (no tofu boxes, no clipped text).
- [ ] Consent screen: "Agree and continue" stays disabled until all boxes are
      ticked; policy links open.
- [ ] All traffic is HTTPS to `loyalty.oneco.solutions` (no certificate
      warnings; airplane-mode errors name the real cause — timeout /
      connection — not a generic "network error").
- [ ] Cold start with no network: app opens and shows the cached/offline
      state instead of crashing.

## 2. Accounts

- [ ] Sign up with phone + 6-digit password (email optional); wrong-format
      phone and mismatched passwords show inline errors.
- [ ] Sign out → sign in again with the same credentials.
- [ ] Wrong password → "Phone number or password is incorrect."
- [ ] Profile → language switch applies immediately and survives a restart.

## 3. Client flows (customer phone)

- [ ] Home shows a wallet card per joined business with the right balance.
- [ ] Discover: search + category chips; business detail opens; **Join**
      creates the wallet once (second Join is impossible).
- [ ] Services list: long service names do **not** squeeze the **Redeem**
      button (fixed width).
- [ ] QR screen (`/qr`): token renders, countdown to the 2-minute expiry,
      Refresh issues a new one.
- [ ] Redeem flow: confirm dialog → short code with 5-minute countdown →
      **expired** state offers "Get a new code".
- [ ] History lists Earned / Spent entries across businesses, newest first.
- [ ] Notifications screen renders in-app messages.
- [ ] **Delete account** (Profile → red tile): explanation dialog, password
      required, wrong password shows the server's reason and stays signed in;
      correct password returns to sign-in and the account can no longer log in.

## 4. Staff flows (staff phone)

- [ ] A staff account lands in the **staff shell** (not the client shell).
- [ ] Camera: permission prompt appears; scan of a client QR succeeds.
- [ ] **Torch**: the flashlight toggle (tooltip "Flashlight") lights the
      scene and scanning works in a dim lobby.
- [ ] **Haptics**: medium impact on a successful scan, heavy impact on
      award/confirm, light/selection ticks in the amount keypad — verify the
      device actually vibrates (some battery-saver modes mute it).
- [ ] Award by phone-number entry (manual fallback) works without the camera.
- [ ] **Offline EARN queue**: enable airplane mode → award coins →
      **pending sync** badge appears with the count → disable airplane mode →
      badge drains within minutes and the client's balance catches up (no
      duplicate coins).
- [ ] **Redeem needs internet**: with airplane mode on, verifying a redemption
      shows the offline explanation and does **not** consume the code.
- [ ] Shift history shows the awards/redemptions made on this device.

## 5. Network and edge cases

- [ ] Toggle Wi-Fi → cellular mid-session: no forced logout, no stuck spinner.
- [ ] Sign in on phone A, then sign in again with the same account on phone
      B: phone A's next action is handled cleanly (session revoked message,
      not a crash).
- [ ] Leave the app backgrounded for 10 minutes → reopen: still usable
      (token refresh happened silently).
- [ ] Kill the app during an offline award → relaunch → the pending item is
      still queued and syncs.

## 6. Record results

| Device | Android | Build (versionCode) | Pass / Fail | Notes |
| --- | --- | --- | --- | --- |
|  |  |  |  |  |

## Afaan Oromoo gabaabaa

Tarreeffannoon kuni meeshaalee dhugaa irratti fayyadamuun hunda ilaala: kaameeraa,
ibsaa, haptics, kuufaa offline earn fi Redemption internet barbaadu. Build
releezii, sun arki, herregiin guutuu galmeessi.
