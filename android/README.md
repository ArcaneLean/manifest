# Manifest for Android

A tiny wrapper app: one full-screen WebView that loads the live site
(`https://arcanelean.github.io/manifest/`) and refuses to go anywhere else.
Web app updates arrive through GitHub Pages as usual (with the in-app
"update available" prompt). You only reinstall the APK when something in
`android/` changes. Design notes: `ARCHITECTURE.md` §7, "Android wrapper".

- **Not a browser**: links to other sites are copied to the clipboard instead
  of opened.
- **Exports work**: "export to file" opens Android's save dialog. Restoring
  from a file opens the file picker.
- **Offline**: works offline after the first load, through the PWA's service worker.

## One-time setup: signing key

Android only installs an update over an app signed with the same key, so
releases are signed with one key kept in the repo's secrets. Generate it once
on any machine with a JDK:

```sh
keytool -genkeypair -v -keystore manifest-release.jks -alias manifest \
  -keyalg RSA -keysize 2048 -validity 36500
base64 -w0 manifest-release.jks > manifest-release.jks.b64
```

Add these under **Settings → Secrets and variables → Actions → Secrets**:

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | contents of `manifest-release.jks.b64` |
| `ANDROID_KEYSTORE_PASSWORD` | the keystore password you chose |
| `ANDROID_KEY_ALIAS` | `manifest` |
| `ANDROID_KEY_PASSWORD` | the key password (same as the keystore password unless you set a different one) |

Keep `manifest-release.jks` somewhere safe, outside the repo. If you lose it,
you'll have to uninstall and reinstall the app, which wipes its data (back up first).

Then run the **Android wrapper** workflow (Actions tab → *Android wrapper* →
*Run workflow*). It publishes a release `android-v1.<n>` with the APK attached.
After that it runs by itself whenever `android/` changes on main.

## Installing on the phone

1. Get the APK onto the phone: download it from the release page on a computer
   and copy it over (USB, or a cloud drive), or open the release page in
   Native Alpha.
2. Open it and allow "install unknown apps" for whichever app you opened it from.
3. Later versions install over the top, and your data stays.

### Moving your data in from Native Alpha (or a browser)

Each app keeps its own copy of the data, so the new app starts empty.

1. In the **old** one: launcher → backups icon → **copy to clipboard**.
2. In the **new** app: launcher → backups icon → **paste to restore** →
   long-press the box → paste → **review pasted backup** → **restore**.

Once you've checked everything is there, you can delete the Native Alpha entry
for Manifest. Backups from now on: **export to file** in the new app.

## Building locally

Needs JDK 17+ and the Android SDK (`sdk.dir` in `android/local.properties`, or
`ANDROID_HOME`):

```sh
cd android
./gradlew assembleRelease   # → app/build/outputs/apk/release/app-release.apk
```

Without the `MANIFEST_KEYSTORE_*` environment variables, the APK is signed with
your local debug key. That's fine for testing, but it won't install over a
release build.
