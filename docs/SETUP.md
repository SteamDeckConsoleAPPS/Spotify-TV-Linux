# Setup and builds

Preview.2 targets Linux x86_64 and uses the public VIDAA TV frontend. No LG bootstrap, application secret or development account is required or included. Music playback and SteamOS hardware behavior still need verification.

## AppImage

```sh
chmod +x Spotify-TV-Linux-0.1.0-preview.2-x86_64.AppImage
./Spotify-TV-Linux-0.1.0-preview.2-x86_64.AppImage --fullscreen
```

First-run setup prepares Widevine through the official ECS Component Updater. Linux requires a new process after first installation; the launcher handles at most one restart while keeping the AppImage mount/extracted directory alive. A repeated restart request becomes a fixed startup error rather than an infinite loop. Only open Spotify TV after the playback setup reports ready.

Sign in through Spotify's displayed flow. Browser state stays in the owner-private `chromium-vidaa/` directory beneath `$XDG_CONFIG_HOME/spotify-tv-linux` (normally `~/.config/spotify-tv-linux`). The provision marker belongs to that same runtime profile. Previous LG/bootstrap profiles are not imported or read. Do not share browser profiles, QR/pairing codes, tokens or cookies.

If FUSE is unavailable:

```sh
./Spotify-TV-Linux-0.1.0-preview.2-x86_64.AppImage --appimage-extract-and-run --fullscreen
```

The app needs the normal Linux GTK3/NSS/GBM/audio/D-Bus environment and a working Chromium sandbox/user-namespace configuration. It does not install system libraries, graphics drivers or a setuid helper, and never retries with `--no-sandbox`. Startup errors are stored privately under `$XDG_STATE_HOME/spotify-tv-linux/startup.log` (normally `~/.local/state/spotify-tv-linux/startup.log`). Review a log before sharing it.

## Steam Deck

Add the AppImage as a **Non-Steam Game** from Desktop Mode. Do not force Proton or Steam Play compatibility. Use a Gamepad layout. Gaming Mode enables fullscreen automatically; `--fullscreen` also works explicitly. If needed, use launch options `--appimage-extract-and-run --fullscreen`. The 16:9 logical interface is letterboxed on 1280×800 displays. Physical controller, audio and resume behavior need a device test.

## Local resource check

```sh
./Spotify-TV-Linux-0.1.0-preview.2-x86_64.AppImage --appimage-extract-and-run --check
```

This starts the bundled runtime's Node mode and validates public local resources. It creates no profile, installs no component and does not contact Spotify. It does not prove DRM initialization or music playback.

## Development

Node.js 22.12 or newer and npm are required. The development dependency uses the official Castlabs GitHub ECS release, not the stock Electron package from the npm registry. The lockfile pins its resolved source commit. `npm start` first runs the distribution's checksum-aware `install-electron`, then a source launcher that also handles one restart.

```sh
npm ci
npm test
npm run test:packaging
npm run check
npm start
```

For an x86_64 AppImage build, also install `curl`, Python 3, `sha256sum`, `tar`, `xz` and `readelf`, then:

```sh
npm run build:appimage
```

The builder verifies the pinned ECS 44.10.1+wvcus archive and every external packaging input against `packaging/tooling.json`. No downloaded Widevine CDM, web assets, bootstrap or account/profile state is copied into the package. Widevine is installed through the official runtime service on the receiving device. Outputs and checksums are written to `dist/`.

`TV_BOOTSTRAP_FILE` is no longer accepted by the VIDAA builder. Preview.1 remains a separate historical release; do not reuse its bootstrap packaging command for preview.2.

## Reporting a problem

Include version, distribution, CPU architecture, session type, launch mode and the fixed non-sensitive status code. Distinguish setup failure, sign-in failure, navigation failure and playback failure. Do not attach account/profile data or raw network captures. See [player initialization evidence](PLAYER-INITIALIZATION.md) for the observed runtime issue and remaining verification.
