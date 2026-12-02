# Preview.2 packaging

The AppImage contains this project's public VIDAA host and the unmodified
Electron for Content Security (ECS) 44.10.1+wvcus distribution. It contains no LG
bootstrap, TV application secret, Google Widevine binary, Spotify frontend,
account session, browser profile, cookies, pairing data or user tokens.

The runtime prepares Widevine on the receiving device using its official
Component Updater. Linux first-install registration requires a new process;
AppRun waits for the owned child and handles one exit 75 restart without
unmounting the application. Steam SIGTERM/SIGINT are forwarded to that child.
The Chromium sandbox is retained; no implicit dependency on a separately
installed application or its sandbox helper is introduced.

ECS/Electron's MIT license and complete Chromium third-party notices remain in
`opt/electron/LICENSE` and `opt/electron/LICENSES.chromium.html`. The AppImage
runtime's source, including its pinned libfuse and squashfuse dependencies, is
provided in the adjacent `-runtime-sources.tar.xz` download. Exact upstream
archives and SHA-256 values are recorded in `packaging/tooling.json`.

ECS sources/build information:
https://github.com/castlabs/electron-releases/tree/v44.10.1%2Bwvcus
Electron upstream sources: https://github.com/electron/electron . Their build
instructions identify the matching Chromium, FFmpeg and other dependencies.

The x86_64 preview targets Linux desktops and Steam Deck; it is not a verified
SteamOS release. The host provides graphics drivers, GTK3/NSS/GBM/audio/D-Bus
libraries and a working Chromium sandbox. The package does not replace glibc,
Mesa, libstdc++ or system graphics libraries. ECS Linux supports temporary EME
sessions; successful key-system initialization is not a guarantee of service
acceptance, persistent licenses or music playback.

Use `--appimage-extract-and-run` without FUSE. `--check` validates local public
resources without a window, component installation, profile or network. It is
not a playback test. Startup failures are written to the owner-private
`$XDG_STATE_HOME/spotify-tv-linux/startup.log`; review logs before sharing.
