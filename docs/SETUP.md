# Setup and builds

This preview targets Linux x86_64. Steam Deck is a target device; a successful SteamOS hardware test has not been recorded yet.

## AppImage

Download `Spotify-TV-Linux-0.1.0-preview.1-x86_64.AppImage` from [Releases](https://github.com/SteamDeckConsoleAPPS/Spotify-TV-Linux/releases).

```sh
chmod +x Spotify-TV-Linux-0.1.0-preview.1-x86_64.AppImage
./Spotify-TV-Linux-0.1.0-preview.1-x86_64.AppImage
```

For fullscreen:

```sh
./Spotify-TV-Linux-0.1.0-preview.1-x86_64.AppImage --fullscreen
```

If the system does not provide usable FUSE support, use the AppImage runtime's extraction mode:

```sh
./Spotify-TV-Linux-0.1.0-preview.1-x86_64.AppImage --appimage-extract-and-run
```

The Chromium sandbox remains enabled. The host needs a Linux desktop environment, its shared-library dependencies and support for the runtime's sandbox/user namespaces. Do not select Proton for this native Linux build.

## Private preview and source builds

The private AppImage includes the TV application bootstrap and opens Spotify TV directly. It contains no personal account session, cookies or user tokens. Choose **Log in** and **Log in with code** to pair your own account.

The following import steps apply to ordinary source builds without the private bootstrap.

1. Open the application. The local setup screen does not open a Spotify account flow automatically.
2. Select **Import TV bootstrap** and choose your own local bootstrap HTML file.
3. Select **Open Spotify TV**.
4. In the original welcome interface, choose **Log in**, then **Log in with code** to reach the pairing screen.

The import accepts the expected official HTTPS Spotify TV endpoint for `platform=webos4plus`, including the required application fragment. A general web page, device package or arbitrary URL is not the expected input.

The repository contains no bootstrap or TV application authorization. The private release bundles only the application bootstrap. QR/PIN sign-in, a personalized Home/catalog and session persistence after restart were verified in the private development trial. Package checks use isolated state and do not inherit the development account. A complete fresh-package account test, music playback and SteamOS hardware behavior remain unverified.

The imported endpoint and browser state are local to:

```text
$XDG_CONFIG_HOME/spotify-tv-linux/
```

When `XDG_CONFIG_HOME` is unset, the default is `~/.config/spotify-tv-linux/`. The endpoint is stored in the owner-private `bootstrap.json` within that directory. Do not attach this directory, a bootstrap or account/session data to an issue.

Press **Ctrl+,** to return to setup, or launch with `--setup`. An explicit local-file import is also available as `--import-bootstrap=/absolute/path/to/your/file.html`; do not place authorization contents in command-line arguments. Browser state is kept in the private `chromium/` subdirectory.

## Add to Steam

In Desktop Mode, add the AppImage as a **Non-Steam Game**. Set its launch options to `--fullscreen`, and use a **Gamepad** controller layout rather than a desktop keyboard/mouse template. Leave forced Steam Play compatibility disabled.

If extraction mode is needed, use `--appimage-extract-and-run --fullscreen` as the launch options. Actual Steam Input and Gaming Mode behavior still need a device test.

The host uses a 16:9 logical content area. A 1280×800 display is letterboxed around the 1280×720 interface rather than cropping its edges.

## Check resources without opening an account

```sh
./Spotify-TV-Linux-0.1.0-preview.1-x86_64.AppImage --appimage-extract-and-run --check
```

The check validates packaged local resources/runtime. It does not read a bootstrap, open a user profile, contact Spotify or test media playback.

## Build from source

Use Node.js 22 or newer and npm. The Linux x86_64 AppImage builder also requires `curl`, Python 3, `sha256sum`, `tar`, `xz` and `readelf`. Pinned packaging inputs are checked against the hashes in `packaging/tooling.json`.

```sh
npm ci
npm test
npm run check
npm start
npm run build:appimage
```

The AppImage and accompanying build/checksum information are written to `dist/`. The ordinary test suite uses owned fixtures and simulated host/controller behavior. It does not connect to a Spotify account.

## Useful issue reports

Include the application version, distribution, CPU architecture, desktop/session type, launch mode and exact non-sensitive error code. State whether the failure occurs in setup, before sign-in or during a user-started playback attempt. Never include a bootstrap fragment, token, QR/pairing code, cookies, browser profile or raw account/network capture.

## Build a private presetup package

For a private build, supply an authorized local bootstrap file to the builder. The file is staged only in the package, never added to source control.

```sh
TV_BOOTSTRAP_FILE=/absolute/path/to/spotify-bootstrap.html npm run build:appimage
```

The build metadata records whether a bootstrap is included. It does not record its contents or private source path. Keep such packages private.
