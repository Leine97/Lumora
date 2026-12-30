# Building Lumora on Windows

Install PowerShell 7, the [Windows prerequisites for Tauri](https://v2.tauri.app/start/prerequisites/), Rust 1.92 or newer and Node.js 22.12 or newer. From the repository root, run

```sh
npm ci
npm run tauri dev
```

Run `npm run tauri build` for the portable executable in `src-tauri/target/release` and the installer in `src-tauri/target/release/bundle/nsis`.

The x64 Windows build fetches VideoLAN.LibVLC.Windows 3.0.24 from NuGet, verifies the package hash and embeds the runtime in the executable. Android uses libvlc-all 3.7.8 from Maven Central. Neither platform needs a separate VLC installation.

See the [test guide](testing.md) to check playback without a Jellyfin server.

## Windows updates

Publish a stable GitHub release tagged `vX.Y.Z` in `Leine97/Lumora`. Match the version in the Rust, Tauri and npm manifests. Attach the unbundled portable `lumora.exe` and the NSIS installer `Lumora_X.Y.Z_x64-setup.exe`. The app uses GitHub’s latest public release and verifies the selected asset against its GitHub SHA-256 digest and byte count. This trusts the publishing account and GitHub. It does not provide an independent publisher signature.

## Building Lumora for Android

Use JDK 21, the Android SDK with platforms 36 and 37, build tools 37.0.0, and NDK 27.2. Set JAVA_HOME, ANDROID_HOME and NDK_HOME. On Windows, enable Developer Mode for symlinks. The checked-in Android project contains the native playback service and Keystore bridge. Skip Tauri initialization.

```powershell
npm ci
rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
./scripts/build.ps1 android
```

The phone build produces `Lumora_X.Y.Z_android-unsigned.apk` in `src-tauri/gen/android/app/build/outputs/apk/`. Sign it locally with apksigner. For releases, keep the same production key and use `Lumora_X.Y.Z_android.apk` on the GitHub release. Android requires the signing identity to match and prompts before installing. Debug-signed test builds are separate from production builds and may need to be uninstalled first, which deletes app storage.

The optional PowerShell 7 signing helper uses a local PKCS12 keystore named `lumora.p12` with alias `lumora` and a DPAPI-protected `password.dpapi` in `$HOME/.android/lumora-signing`. Run `./sign-android.ps1 -Platform android` or `./sign-android.ps1 -Platform android-tv` after building. Keep a recoverable copy of the key and its password outside the repository. The protected password file depends on the Windows account and computer that created it.

Run `npm run build` and `node tests/mobile.mjs` to test the touch layout, video controls and touch lock in Chrome. Check Android media controls, background playback and session restore in an emulator or on a device.

## Building Lumora for Android TV

Use the Android prerequisites above and run `./scripts/build.ps1 android-tv`. This builds a separate universal APK for ARM64, ARMv7, x86 and x86-64. The TV package is `app.lumora.jellyfin.tv`. The phone package remains `app.lumora.jellyfin`.

Sign `src-tauri/gen/android/app/build/outputs/apk/Lumora_X.Y.Z_android-tv-unsigned.apk` locally and attach it as `Lumora_X.Y.Z_android-tv.apk` to the same stable GitHub release as the other platforms. Each build looks for its own asset. Use the named output files because Gradle reuses the intermediate universal APK path.

Run `node tests/tv.mjs` after the frontend build to check remote navigation against the sample library. On Android TV, also check the launcher tile, keyboard entry, media keys, playback and Back using a remote.
