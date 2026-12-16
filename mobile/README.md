# To Do Desk — Android app

This folder wraps the live site (`todo.jmaluminium.com:3000`) in a native Android shell via
[Capacitor](https://capacitorjs.com/) — it is not a separate copy of the app; it loads the real
site directly, so every change deployed to the server shows up in the app immediately, with no
app update needed. The only things that live here are native plumbing: the app icon, splash
screen, permissions, and the push-notification bridge.

Direct `.apk` install (no Play Store), Android only, for now.

## One-time setup you need to do

### 1. Firebase (for real push notifications)

1. Go to the [Firebase console](https://console.firebase.google.com/) and create a project (any
   name, e.g. "To Do Desk").
2. Inside it, click **Add app -> Android**, and use this exact package name:
   `com.jmaluminium.todo`
3. Skip the "download config file" step's SDK instructions — just download the
   **`google-services.json`** file it offers and keep it somewhere safe. Do **not** commit it to
   this repo (it's git-ignored on purpose).
4. In the Firebase console, go to **Project settings -> Service accounts -> Generate new private
   key**. This downloads a second JSON file — this one lets the server send pushes. Keep it safe
   too; it's sensitive (treat it like a password).
5. Base64-encode both files and add them as GitHub Actions secrets on this repo (**Settings ->
   Secrets and variables -> Actions**):
   - `GOOGLE_SERVICES_JSON_B64` — `base64 -w0 google-services.json` (used by the Android build)
   - The server itself needs the *other* file's raw JSON as its `FIREBASE_SERVICE_ACCOUNT_JSON`
     environment variable (not base64 — paste the JSON as-is) so `lib/push.ts` can send pushes.

### 2. The app signing keystore

Android requires every release build to be signed with the same key for its whole life — if this
key is ever lost, no future update can be installed over an existing install; everyone would need
to uninstall and reinstall. A keystore has already been generated and handed to you alongside this
change (`todo-desk-release.keystore` + its passwords) — do not regenerate it. Add it as four more
repo secrets:

- `ANDROID_KEYSTORE_B64` — `base64 -w0 todo-desk-release.keystore`
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`

(the exact values are in the `todo-desk-keystore-passwords.txt` file you were given alongside the
keystore)

## Building the APK

This sandbox can't reach Google's Maven/Gradle servers, so the actual build runs in **GitHub
Actions** (`.github/workflows/android-build.yml`), which has full internet access. It fires
automatically on any push that touches `mobile/**`, or you can trigger it manually from the
**Actions** tab (**Run workflow**). Either way:

- A signed `app-release.apk` is attached to the run as a downloadable **build artifact**.
- A manual ("Run workflow") run additionally publishes a **GitHub Release** with the APK attached,
  which is the easiest permanent link to hand to people for sideloading.

## Changing the server address

`capacitor.config.json`'s `server.url` is the one place the app's target address lives. It's
currently `http://todo.jmaluminium.com:3000` (plain HTTP — Capacitor doesn't require HTTPS, unlike
a installable PWA). Once the vendor's SSL update for `todo.jmaluminium.com` lands, change this to
`https://todo.jmaluminium.com` (no port) and push — the next CI build picks it up.
