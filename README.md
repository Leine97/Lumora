<p align="center"><img src="public/lumora.svg" width="82" alt=""></p>
<h1 align="center">Lumora</h1>
<p align="center">An independent movie, TV and music player for <a href="https://jellyfin.org/">Jellyfin</a> on Windows, Android and Android TV.</p>
<p align="center"><a href="https://github.com/Leine97/Lumora/releases/latest"><strong>Download Lumora</strong></a> · <a href="#get-started">Get started</a> · <a href="https://github.com/Leine97/Lumora/issues/new/choose">Report a bug or suggest a feature</a></p>

![Lumora on Windows with the sample library open](docs/images/0.7.2/windows.jpg)

<p align="center">
  <img src="docs/images/0.7.2/android-home.jpg" width="31%" alt="Continue watching on Android">
  <img src="docs/images/0.7.2/android-details.jpg" width="31%" alt="Episode details on Android">
  <img src="docs/images/0.7.2/android-series.jpg" width="31%" alt="Series library on Android">
</p>

![Music home with recently added albums, recently played tracks and playback controls](docs/images/0.7.2/windows-music.jpg)

<details>
<summary>See Lumora on Android TV</summary>

![Browsing Continue watching with the TV remote](docs/images/0.7.2/android-tv.jpg)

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

## Cast to a TV

On Windows or an Android phone or tablet, select **Cast** next to Refresh and choose a device. You can also use Cast in the video player to continue watching on your TV.

- **Jellyfin** · Open Lumora on Android TV or another compatible Jellyfin player and sign in to the same server.
- **Google Cast** · Connect both devices to the same trusted local network and keep Lumora open while casting. Video playback requires Jellyfin transcoding.

Select Cast again to pause, seek or stop playback.

## Development

Lumora uses Rust, Tauri and React. See the [build guide](docs/development.md), [playback tests](docs/testing.md) and [security policy](SECURITY.md).

## License

© 2027 Leine97 · [GPL-3.0-only](LICENSE) · [Required attribution](NOTICE) · [Third-party notices](THIRD-PARTY-NOTICES.txt) · [Sample photography](docs/photos.md)
