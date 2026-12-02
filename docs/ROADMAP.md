# Roadmap

The objective is a usable TV/console experience on Linux and Steam Deck, with the original Spotify TV interface and clear evidence for each working feature.

| Milestone | State |
| --- | --- |
| Recover the genuine entry point and identify platform dependencies | Completed in private research; application bootstrap available in the private preview |
| Render original welcome and Connect screens on Linux | Observed on the development host |
| QR/PIN sign-in and personalized Home/catalog | Verified in the private Linux trial |
| Preserve sign-in after application restart | Verified in that trial |
| Local bootstrap import and Linux platform adapter | Implemented |
| Standard controller translation | Implemented; simulated-controller tests pass |
| Native Linux x86_64 AppImage packaging | Preview build path |
| Complete account test from a fresh released package | Pending |
| Music playback through the original TV player | Pending |
| Real Steam Deck / SteamOS validation | Pending |
| Controller, touch, audio-device and suspend/resume testing | Pending on target hardware |
| Broader integration of desktop/backend controls | Separate implementation work |

## Next validation pass

1. Verify a user-started track and separate account/service failures from browser EME, codec and audio failures.
2. Repeat import and sign-in from a fresh package, without inheriting the private trial's state.
3. Test the exact released AppImage on SteamOS in Desktop and Gaming Mode, including Steam Input.
4. Check reconnect, focus changes, fullscreen, suspend/resume and network interruption.

No stable release or working audio claim follows from unit tests or a rendered welcome screen. Progress is recorded against the tested build and environment.
