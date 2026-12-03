# Spotify TV for Linux

**Spotify's original TV interface in a controller-friendly Linux host, targeting Steam Deck.**

[Ελληνικά](README.el.md) · [Setup](docs/SETUP.md) · [Controls](docs/CONTROLS.md) · [Playback investigation](docs/PLAYER-INITIALIZATION.md) · [Releases](https://github.com/SteamDeckConsoleAPPS/Spotify-TV-Linux/releases)

![Original Spotify TV welcome screen on Linux](docs/screenshots/spotify-tv-welcome.png)

*An actual earlier Linux TV-interface capture. The current preview uses Spotify's public VIDAA frontend.*

The interface loads dynamically from Spotify. This project supplies the Linux window, fullscreen layout, controller translation and playback-runtime preparation. No LG bootstrap, TV application secret, account, cookies, user token or Spotify frontend bundle is included.

## Preview.2

**0.1.0-preview.2 · Linux x86_64 · experimental**

- Opens the original VIDAA TV frontend directly, without importing a bootstrap.
- Uses Electron for Content Security (ECS) 44.10.1+wvcus instead of stock Electron.
- Prepares Widevine through the runtime's official Component Updater before opening the remote interface.
- Handles one Linux process restart after first component installation or a component/runtime update.
- Provides fullscreen launch, a 16:9 interface, keyboard navigation and standard-controller translation.
- Keeps its browser session and component state in private local storage.

The earlier stock-runtime trial rejected Widevine initialization. A controlled ECS trial accepted the key system and created MediaKeys. **This is not yet a verified music-playback result.** Account sign-in and personalized Home were observed in the earlier private development trial; those sessions are not shipped. Complete music playback and Steam Deck/SteamOS hardware validation remain open. See the [recorded evidence and limits](docs/PLAYER-INITIALIZATION.md).

## Run the AppImage

```sh
chmod +x Spotify-TV-Linux-0.1.0-preview.2-x86_64.AppImage
./Spotify-TV-Linux-0.1.0-preview.2-x86_64.AppImage
```

The first run needs internet access to prepare the official playback component and may restart once. Then sign in using the options shown by Spotify. Nothing from the development account is inherited.

Add the AppImage as a **Non-Steam Game**, leave Proton disabled, and use `--fullscreen` if desired. Steam Gaming Mode enables fullscreen automatically. On systems without FUSE:

```sh
./Spotify-TV-Linux-0.1.0-preview.2-x86_64.AppImage --appimage-extract-and-run --fullscreen
```

The Chromium sandbox stays enabled. See [setup](docs/SETUP.md) for requirements and startup diagnostics.

## Develop and build

Use Node.js 22.12 or newer:

```sh
npm ci
npm test
npm run test:packaging
npm run check
npm start
npm run build:appimage
```

The development dependency resolves the official Castlabs ECS release. `npm start` runs its checksum-aware `install-electron` tool first, then the source launcher. The AppImage builder separately verifies its pinned ECS archive and packaging-tool SHA-256 values. Build outputs are written to `dist/`.

`--check` validates local resources without creating a profile, downloading a component or contacting Spotify. Unit and packaging tests exercise owned code and controlled fixtures; they do not prove account access, DRM authorization, playback quality or SteamOS compatibility.

## Next

Verify complete music playback, test a fresh AppImage on Steam Deck, and validate controller navigation, audio devices and suspend/resume. Spotify can change its remotely supplied interface independently of this project.

## License and credits

Owned integration code is [MIT licensed](LICENSE). [Castlabs ECS](https://github.com/castlabs/electron-releases) and [Electron](https://github.com/electron/electron) provide the desktop/media runtime. Widevine is obtained separately through the official runtime component service. Spotify's interface, service and branding remain the property of Spotify AB. Independent community project by [SteamDeckConsoleAPPS](https://github.com/SteamDeckConsoleAPPS).

<!-- screenshots:start -->

## Screenshots

<table>
<tr><td width="50%"><img src="docs/screenshots/spotify-tv-welcome.png" alt="Original Spotify TV welcome screen." width="480" /><br />Original Spotify TV welcome screen.</td><td width="50%"><img src="docs/screenshots/spotify-tv-home-focused.png" alt="Spotify TV home with an artist tile focused; this is not an opened album page." width="480" /><br />Spotify TV home with an artist tile focused; this is not an opened album page.</td></tr>
<tr><td width="50%"><img src="docs/screenshots/spotify-tv-home-device-status.png" alt="Spotify TV home showing a playing-device indicator; the image alone does not establish local audio output." width="480" /><br />Spotify TV home showing a playing-device indicator; the image alone does not establish local audio output.</td></tr>
</table>

<!-- screenshots:end -->

