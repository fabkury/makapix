# Owner setup — push notifications

Steps only the owner can do (consoles, keys). Tick them off in
`PROGRESS.md`. Nothing here blocks the live hints; push stays inert until
step 3 is done on an environment.

The Firebase project is **`makapix-club`** (created for the first attempt,
unused since 2026-08-11).

## 1. Firebase console — register the apps

<https://console.firebase.google.com> → project **makapix-club** → ⚙ Project
settings → **General** → "Your apps".

1. **Add app → Android.** Package name `club.makapix.app`. Nickname free.
   SHA-1 is not needed for messaging. Download **`google-services.json`**.
2. **Add app → iOS.** Bundle ID `club.makapix.app`. Download
   **`GoogleService-Info.plist`**.
3. Skip the "add SDK" wizard pages.
4. The app repository is public, so neither file is committed; the app
   starts Firebase from four build values (app repo
   `docs/push-notifications.md`):
   - **Android** builds on the owner's development machine and reads the
     git-ignored `app/android/app/google-services.json` there. The Android
     app is already registered and that file is in place; nothing to do
     unless `build_android.ps1` prints "Push notifications: OFF".
   - **iOS** builds in Codemagic. Copy four values from
     `GoogleService-Info.plist` into the `makapix_ios` variable group
     (<https://codemagic.io> → Applications → makapix-app → ⚙ →
     **Environment variables**; the account is personal, so there are no
     team-level global variables), each marked Secret: `FCM_IOS_API_KEY` = `API_KEY`, `FCM_IOS_APP_ID` =
     `GOOGLE_APP_ID`, `FCM_SENDER_ID` = `GCM_SENDER_ID`, `FCM_PROJECT_ID` =
     `PROJECT_ID`.

If either app is already listed from the first attempt, just download its
file again.

## 2. Firebase console — check the API

⚙ Project settings → **Cloud Messaging**. "Firebase Cloud Messaging API
(V1)" must read **Enabled**. If it shows disabled, open the ⋮ menu → "Manage
API in Google Cloud Console" → Enable. (The legacy API can stay disabled.)

## 3. New service-account key (the server's credential)

1. ⚙ Project settings → **Service accounts** → **Generate new private key**
   → a JSON file downloads.
2. Copy it to the VPS and lock it down:

   ```bash
   # from your computer
   scp ~/Downloads/makapix-club-firebase-adminsdk-XXXX.json fab@<vps>:~/secrets/makapix/
   # on the VPS
   chmod 600 ~/secrets/makapix/makapix-club-firebase-adminsdk-*.json
   ```

3. **Retire the August key.** Google Cloud console →
   <https://console.cloud.google.com/iam-admin/serviceaccounts?project=makapix-club>
   → the `firebase-adminsdk-…` account → **Keys** → delete the key whose ID
   starts with `ce08cee6b2` (the old file's suffix). Then on the VPS:

   ```bash
   rm ~/secrets/makapix/makapix-club-firebase-adminsdk-fbsvc-ce08cee6b2.json
   ```

4. Point each environment at the new file. Add one line to
   `/opt/makapix-dev/deploy/stack/.env.dev` and, when deploying,
   `/opt/makapix/deploy/stack/.env.prod`:

   ```
   FCM_CREDENTIALS_HOST_PATH=/home/fab/secrets/makapix/<new file name>.json
   ```

   Then recreate api + worker (`make up` in that checkout; a plain restart
   keeps the old environment). Tell Claude when the file is in place — it
   can do this step and verify the credential with a dry-run send.

## 4. Apple — APNs key (iOS push)

1. <https://developer.apple.com/account/resources/authkeys/list> → **+** →
   name "Makapix APNs" → tick **Apple Push Notifications service (APNs)** →
   **Configure** → Environment **Sandbox & Production** (the default is
   Sandbox only, and it cannot be changed later), Team Scoped → Save →
   Continue → Register → **Download** the `.p8` (one chance only). Note the
   **Key ID**; your **Team ID** is under Membership details.
2. Firebase console → ⚙ Project settings → **Cloud Messaging** → the iOS app
   → **APNs Authentication Key** → Upload: the `.p8`, Key ID, Team ID, in
   **both** rows (development and production).
3. Keep the `.p8` somewhere safe (e.g. `~/secrets/makapix/`, chmod 600). The
   server never needs it; Firebase does.

## 5. Apple — enable the capability

<https://developer.apple.com/account/resources/identifiers/list> →
`club.makapix.app` → tick **Push Notifications** → Save. Existing
provisioning profiles become invalid; the Codemagic pipeline fetches or
creates signing files on each build, so the next build regenerates them. The
app team adds the entitlement in the Xcode project.

## 6. Store forms (with the app team)

- Play Console → App content → **Data safety**: device or other IDs (push
  token), collected, for app functionality.
- App Store Connect → **App Privacy**: Identifiers → Device ID, linked to
  the user, app functionality.
- Device model and OS version (they ride in the app's User-Agent, and the
  raw string is kept with each upload in `source_details._server`):
  - Play: App info and performance → **Diagnostics**, collected, not
    shared, not ephemeral, required, for app functionality, analytics, and
    fraud prevention/security.
  - App Store: Diagnostics → **Other Diagnostic Data**, app functionality
    and analytics, linked to the user, no tracking.

The website's privacy page describes push tokens and the app's User-Agent.
