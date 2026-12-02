# Spotify TV for Linux

**An experimental Linux host for Spotify's original TV interface, built for controller navigation and targeting Steam Deck.**

[Ελληνικά](README.el.md) · [Setup](docs/SETUP.md) · [Controls](docs/CONTROLS.md) · [Roadmap](docs/ROADMAP.md) · [Releases](https://github.com/SteamDeckConsoleAPPS/Spotify-TV-Linux/releases)

![Original Spotify TV welcome screen rendered on Linux](docs/screenshots/spotify-tv-welcome.png)

*A real development-host capture. It demonstrates the welcome screen, not completed sign-in or music playback.*

The interface is served dynamically by Spotify. This repository contains the Linux host, platform integration, controller translation, tests and packaging. It does not redistribute Spotify's frontend or a TV application credential.

## Current status

**0.1.0-preview.1 · Linux x86_64 · experimental**

| Area | Verified state |
| --- | --- |
| Original TV welcome and Connect screens | Rendered on the Linux development machine |
| Linux host and private bootstrap import | Implemented |
| Standard Xbox-style controller translation | Implemented and tested with simulated controllers |
| QR/PIN sign-in | Verified in the private Linux development trial |
| Personalized Home and real account catalog | Loaded in that trial |
| Sign-in after an application restart | Preserved in that trial |
| Music playback | Not verified |
| Steam Deck / SteamOS hardware | Not tested yet |

The account results above belong to the private development session. The private preview contains the TV application bootstrap, but no personal account session, cookies or user tokens. Sign in with your own account on each device.

**The private AppImage opens Spotify TV directly.** Its application bootstrap is included. The source repository contains no bootstrap credential; ordinary source builds still support local import.

## What is included

- A local setup screen for importing a bootstrap and opening the original TV interface.
- A Linux platform adapter with a local host identity and an isolated browser session.
- Fullscreen launch, a TV-sized layout, keyboard navigation and a standard-controller input translator.
- Neutral-stick protection, direction repeat and cleanup when the controller disconnects or the window loses focus.
- An x86_64 AppImage build and a headless resource check.

The original TV player uses its own browser media/session stack. The separate MPRIS, Soloist and catalog adapters in the source are not automatically the playback backend of that interface. See [architecture and limits](docs/ARCHITECTURE.md).

## Try the preview

Download the x86_64 AppImage from [Releases](https://github.com/SteamDeckConsoleAPPS/Spotify-TV-Linux/releases), then:

```sh
chmod +x Spotify-TV-Linux-0.1.0-preview.1-x86_64.AppImage
./Spotify-TV-Linux-0.1.0-preview.1-x86_64.AppImage
```

The private preview opens the original Spotify TV interface. Choose **Log in**, then **Log in with code**, and scan the QR code or follow the displayed pairing instructions. Your account session stays on your device. Source builds without a bundled bootstrap show the import screen instead.

[Setup instructions](docs/SETUP.md) cover Steam, fullscreen launch, systems without FUSE and the resource check. The AppImage is a native Linux application; it does not use Proton.

## Develop and build

```sh
npm ci
npm test
npm run check
npm start
npm run build:appimage
```

The check validates local runtime/resources without reading a bootstrap, creating a user profile or contacting Spotify. Automated tests cover owned host/input/backend logic; passing them does not establish account access, DRM support or playback on a real device.

## Next milestones

1. Verify music playback and distinguish authentication, browser media and service errors.
2. Validate the complete import/sign-in flow from a fresh packaged installation.
3. Test the AppImage, controller, audio and resume behavior on SteamOS hardware.
4. Refine the Linux adapter against the original interface's actual behavior.

Spotify can change the remotely served interface independently of this host. Such changes may require an adapter update. Follow the [roadmap](docs/ROADMAP.md) for the evidence and remaining work.

## License and credits

Owned integration code is available under the [MIT license](LICENSE). [Electron](https://github.com/electron/electron) supplies the desktop runtime. Spotify's remotely served interface, service and branding remain the property of Spotify AB. This is an independent community project from [SteamDeckConsoleAPPS](https://github.com/SteamDeckConsoleAPPS).
