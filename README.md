<p align="center"><img src="public/lumora.svg" width="82" alt=""></p>
<h1 align="center">Lumora</h1>
<p align="center">An independent movie, TV and music player for <a href="https://jellyfin.org/">Jellyfin</a> on Windows, Android and Android TV.</p>
<p align="center"><a href="https://github.com/Leine97/Lumora/releases/latest"><strong>Download Lumora</strong></a> · <a href="#get-started">Get started</a> · <a href="https://github.com/Leine97/Lumora/issues/new/choose">Report a bug or suggest a feature</a></p>

![Lumora on Windows with the sample library open](docs/images/windows.jpg)

<p align="center">
  <img src="docs/images/android-home.jpg" width="31%" alt="Continue watching on Android">
  <img src="docs/images/android-details.jpg" width="31%" alt="Episode details on Android">
  <img src="docs/images/android-series.jpg" width="31%" alt="Series library on Android">
</p>

## What you can do

- Start a movie on your TV and finish it on your phone.
- Find your next episode in Continue watching and skip intros when your server provides them.
- Watch together in a Jellyfin SyncPlay group.
- Download movies, episodes or whole seasons to watch offline, or let Smart Downloads keep the next episodes ready.
- Request movies and seasons and see what's coming up with a linked Seerr account through Jellyfin Enhanced.
- Set a preferred audio language for each library and adjust subtitles as you watch.
- Open an artist from a song or album to see every track, release and guest appearance in your library.
- Build mixes, edit playlists, follow synced lyrics and keep your favorite music offline.
- Adjust the equalizer and crossfade on Windows or keep music playing in the background on Android.
- Choose what appears on your home screen with [Media Bar Enhanced](https://github.com/CodeDevMLH/jellyfin-plugin-media-bar-enhanced) or show recent additions.
- Switch between English and German.

If you run the server, you can also manage libraries and users, refresh metadata and control active sessions from Settings.

<details>
<summary>See Lumora on Android TV</summary>

![Browsing Continue watching with the TV remote](docs/images/android-tv.jpg)

</details>

## Get started

Choose a file from the [latest release](https://github.com/Leine97/Lumora/releases/latest).

| Platform | Download |
| --- | --- |
| Windows x64 | `Lumora_*_x64-setup.exe` to install, or `lumora.exe` to run it directly |
| Android 8+ phones and tablets | `Lumora_*_android.apk` |
| Android TV 8+ | `Lumora_*_android-tv.apk` for remote navigation |

Sign in with your Jellyfin server address and account, or choose **Explore the sample library** to try Lumora without a server.

Lumora checks GitHub for updates at startup. You can dismiss an update or turn off checks in **Settings → Updates**. Windows requires [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/) and may warn you about the unsigned installer and portable app.

## Development

Lumora uses Rust, Tauri and React. See the [build guide](docs/development.md), [playback tests](docs/testing.md) and [security policy](SECURITY.md).

## License

© 2026 Leine97 · [GPL-3.0-only](LICENSE) · [Required attribution](NOTICE) · [Third-party notices](THIRD-PARTY-NOTICES.txt) · [Sample photography](docs/photos.md)
