# Preview packaging

The default AppImage contains this project's public host and an unmodified
Electron44.8.0 distribution. It contains no Spotify application bundle, web
assets, bootstrap credential, pairing data, account, session or imported package.
An explicitly requested private build can include a validated TV application
bootstrap using `TV_BOOTSTRAP_FILE`. Its build-info marks `bootstrapIncluded:true`
and `credentialFree:false`. Such an artifact contains private application
authorization and must not be published publicly. It still includes no account
session, browser cookies, user pairing data or profile. The bootstrap is staged
only inside that private AppDir, never in the repository or source archive.

Electron's MIT license and its complete Chromium third-party notices remain in
`opt/electron/LICENSE` and `opt/electron/LICENSES.chromium.html`. The AppImage
runtime's source, including its pinned libfuse and squashfuse dependencies, is
provided in the adjacent `-runtime-sources.tar.xz` download. Exact upstream
archives and SHA-256 digests are recorded in `packaging/tooling.json`.

Runtime build instructions are included in the pinned type2-runtime source.
Electron's source is available at
https://github.com/electron/electron/tree/v44.8.0 ; its source/build instructions
identify the matching Chromium, FFmpeg and other upstream dependencies.

The x86_64 preview targets Linux desktops and Steam Deck. It is not a verified
SteamOS release. The host must provide a graphical session, D-Bus/audio and the
normal Electron desktop libraries. The build does not bundle glibc, graphics
drivers, Mesa, libstdc++ or replace system libraries. Chromium user namespaces
must be available; the launcher never disables the sandbox automatically.

For a FUSE-free run, use `--appimage-extract-and-run`. `--check` starts the
bundled Electron Node runtime and validates public packaged resources without
opening a window, using credentials or contacting Spotify. This is a startup
check, not evidence of remote UI, sign-in or music playback compatibility.

Startup failures are recorded in an owner-private `startup.log` below
`$XDG_STATE_HOME/spotify-tv-linux` (normally `~/.local/state/spotify-tv-linux`).
Treat this local log as private; do not attach it publicly without reviewing it.
