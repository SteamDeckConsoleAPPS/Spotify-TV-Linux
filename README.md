# Spotify TV for Linux

Spotify’s original TV interface in a Linux host for music listening from the couch.

**Working preview.** The current integration opens Spotify’s public VIDAA frontend with the playback runtime prepared before sign-in. Music playback and device compatibility should be rechecked with each packaged preview.

[Ελληνικά](README.el.md) · [All apps](https://github.com/SteamDeckConsoleAPPS) · [Releases](https://github.com/SteamDeckConsoleAPPS/Spotify-TV-Linux/releases)

<!-- release-status:start -->
**AppImage:** [Download a preview from Releases](https://github.com/SteamDeckConsoleAPPS/Spotify-TV-Linux/releases). The published preview targets Linux x86_64; check the version and SHA-256 checksums before testing.
<!-- release-status:end -->

## Features

- Original dynamically served VIDAA TV interface; no imported LG bootstrap.
- Electron for Content Security runtime and normal native playback-component preparation.
- Private persistent session and one genuine process restart when component registration requires it.
- Fullscreen launch, proportional 16:9 layout, keyboard navigation and standard-controller translation.
- No shipped account, cookies, user token or TV application secret.

## Screenshots

<table>
<tr><td width="50%"><img src="docs/screenshots/spotify-tv-welcome.png" alt="Original Spotify TV welcome — earlier Linux capture." width="480" /><br />Original Spotify TV welcome — earlier Linux capture.</td><td width="50%"><img src="docs/screenshots/spotify-tv-home-focused.png" alt="Original Spotify TV Home and focus state." width="480" /><br />Original Spotify TV Home and focus state.</td></tr>
<tr><td width="50%"><img src="docs/screenshots/spotify-tv-home-device-status.png" alt="Original Spotify TV Home and device status." width="480" /><br />Original Spotify TV Home and device status.</td></tr>
</table>

## Try on Steam Deck / Linux

When a verified AppImage asset is available, make it executable and open it once in Desktop Mode. Add it to Steam as a native Linux non-Steam game, **without Proton**. Use the provider's ordinary sign-in screens. First setup needs internet access; some playback runtimes request one restart.

If FUSE is unavailable, `--appimage-extract-and-run` is the fallback for supporting AppImages. Keep sandboxing enabled. Each app, build and handheld needs its own physical-device test; a development-PC playback result is a separate milestone.

## Controls

D-pad / left stick → arrows · A → Enter · B → Back where supported · F11 → fullscreen. Physical-controller behavior remains app/build dependent.

## Validation and limits

The gallery contains earlier TV-interface captures; the current preview uses the public VIDAA entry. Earlier runtime checks verified playback-component initialization. End-to-end music playback should be checked again after a fresh installation; those initialization checks alone do not measure audible output. Fresh-install playback, physical Deck controls, audio-device switching and suspend/resume remain validation targets.

[Setup](docs/SETUP.md) · [Controls](docs/CONTROLS.md) · [Architecture](docs/ARCHITECTURE.md) · [Playback investigation](docs/PLAYER-INITIALIZATION.md) · [Roadmap](docs/ROADMAP.md)

<details>
<summary>Source development</summary>

Use Node.js 22.12 or newer.

```sh
npm ci
npm test
npm run test:packaging
npm run check
npm start
npm run build:appimage
```

The launcher and builder verify their pinned runtime inputs. `--check` opens no window, creates no profile and makes no service request.

</details>

## License and credits

Owned integration code is [MIT licensed](LICENSE). [Castlabs ECS](https://github.com/castlabs/electron-releases) and [Electron](https://github.com/electron/electron) provide the desktop/media runtime. Widevine is obtained separately through the official runtime component service. Spotify's interface, service and branding remain the property of Spotify AB. Independent community project by [SteamDeckConsoleAPPS](https://github.com/SteamDeckConsoleAPPS).
