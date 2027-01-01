# Testing on Windows

Install Chrome and put FFmpeg on PATH. From the project root, after `npm ci`, run the following commands.

```sh
npm run build
npm test
node tests/casting.mjs
cargo test --locked --release --features tauri/custom-protocol --manifest-path src-tauri/Cargo.toml
cargo build --locked --release --features tauri/custom-protocol --manifest-path src-tauri/Cargo.toml --example fixture
node tests/windows.mjs
node tests/windows.mjs --native-playback
```

Run `node tests/vlc.mjs` after building the frontend to test progress, pause, manual exit, automatic advance and decoder failure with simulated native events. The Rust test `vlc_decodes_sample` decodes local video with the bundled Windows engine. The Windows fixture uses the browser engine for its HTML video and HLS assertions by default. With `--native-playback` it uses the bundled Windows engine for HLS and silent music, including the MP3 fallback. It prints the host PID so you can check audio session ownership in Windows.

The browser checks use the sample library at three window sizes, including the episode list and timed WebVTT subtitles. The Windows test launches a separate WebView2 profile and a mock Jellyfin server on loopback. It checks sign-in, session restore, Spotlight ordering and fallback, favorites, direct play, subtitles, HLS, progress and sign-out using local media.

The Windows fixture uses FFmpeg to prepare a 360p HLS stream. It checks that changing quality preserves the paused position and that the client requests encoder cleanup. It also checks automatic recovery when direct play fails, shared skip preferences, and the audio track requested for each library. Run the tests after the frontend build finishes because Tauri embeds files from `dist`.

These tests do not require a Jellyfin account. Real server permissions, installed plugins and codecs can vary.

Download tests cover a rejected request, cancellation, separate storage locations, local playback, seeking, subtitles and resuming after a reload while the mock server is unavailable. The folder picker uses a temporary test directory. Update tests simulate GitHub metadata, asset verification and the UI handoff without running an installer.

Music tests use locally generated silence. The fixture checks the music library, queue, playlists, navigation and audio fallback. Admin tests use mock libraries and tasks, including a permission change between opening a confirmation and submitting it.
