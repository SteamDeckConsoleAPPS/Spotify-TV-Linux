# Architecture and limits

## Original TV frontend

The host opens Spotify's remotely served TV application in an isolated Electron browser session. The frontend is fetched from Spotify; its JavaScript and styles are fetched dynamically. The source repository contains no application authorization. An explicitly configured private build can bundle the application bootstrap.

The Linux adapter supplies the host-facing platform behavior needed for initialization and input. It uses a local Linux identity rather than copying an LG device identity. The TV entry point is read from the private build bootstrap, or from an explicit local import in ordinary source builds.

## Media and service boundaries

The original frontend has its own authenticated Spotify session, catalog/queue logic and Harmony browser player. Static source analysis identified Encrypted Media Extensions, MediaSource/SourceBuffer, capability negotiation and codec restrictions. Rendering the welcome screen does not establish that this runtime can authenticate, acquire a media license or play a track.

The source also contains owned MPRIS, Soloist and optional catalog adapters. MPRIS controls an existing desktop player; the original TV frontend is a different playback path. Those adapters are not automatically connected to the TV application's player or account session.

## Validation boundaries

- **Observed in the private Linux trial:** original welcome and Connect screens, QR/PIN sign-in, personalized Home/catalog and sign-in retained after an application restart.
- **Implemented and tested offline:** owned host, import/resource rules, adapters and controller translation.
- **Not established:** actual music playback, a complete account test from a fresh public package and SteamOS hardware behavior.

The private trial's account session, cookies and user tokens are not part of the repository or release. The private AppImage contains only the TV application bootstrap. Package checks use a clean setup and do not inherit that authenticated state.

Tests use owned synthetic fixtures. A passing resource check establishes packaging integrity within its checks, not service compatibility. A subscription alone is not evidence that the experimental host's media path works.

## Upstream changes

Spotify controls the remote interface and service responses. Layouts, rollout decisions, authentication requirements and SDK behavior may change independently of this host. The adapter may need updates, and different devices/accounts may receive different interfaces.

## Repository boundaries

`src/` contains owned integration code. `test/` contains automated checks. `packaging/` contains the build logic. Local research, acquired device packages, application authorization and account state are excluded from version control. An optional private packaging input stages only the application bootstrap; account state is always excluded.
