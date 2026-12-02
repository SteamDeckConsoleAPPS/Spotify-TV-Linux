# Player initialization investigation

## Reported symptom

In preview.1, selecting an album could update focus and hero artwork while doing
nothing with a controller, mouse or touch. Music playback was not verified in that
release. This symptom is not sufficient to diagnose an input problem.

## Static finding

The inspected Spotify frontend's shortcut handler gates both album navigation and
the optional playback action on a player context. A failed player factory can leave
that context null. Consequently, a player initialization failure can also prevent
album navigation. This is a static dependency finding, not proof that every album
failure has the same cause. The provider frontend is not included in this repository.

## Runtime observations, 2 December 2026

| Probe | Result | Scope |
| --- | --- | --- |
| Stock Electron 44.8.0, local secure-context capability page | Widevine `NotSupportedError`; AAC and Opus MSE available | No account, media or license request |
| Same runtime with the installed Chrome CDM path and version switches | Widevine still unavailable | No account, media or license request |
| Castlabs ECS 44.10.1+wvcus, official component provisioning followed by a fresh process | Widevine available | Isolated capability test |
| Previous authenticated TV research host using ECS after component provisioning | `EME_ACCESS_WV_GRANTED`, then `EME_CREATE_KEYS_SUCCESS` | Real frontend startup; no play action performed |

The last run retained the previous session without copying or resetting account
data. Its screen indicated that another Spotify Connect device was playing; that
is **not** evidence of local audio playback. Raw session data and personalized
screenshots are excluded from Git.

REA references for the last two application preparation/startup observations:

- Component preparation: `ev_867720e9b9175e2b0bcaa331230f00ffb95cd7dc904bde4d937b7a3e3b71d779`.
- Frontend startup: `ev_789218d2b0fde0e23eb743fa27f25c6e39a48152f3dca6e727005a85b2efb1b4`.

## Candidate change and remaining checks

Preview.2 uses the public VIDAA frontend in a fresh profile, waits for legitimate
Widevine provisioning, and performs a bounded process restart on Linux when the
component changes. It does not import an LG bootstrap or reuse the LG session.
The TV layout is fitted to a logical 1280×720 frame, including on 1280×800 Deck
screens. Its renderer permits user-directed TV/Connect playback without requiring
a trusted mouse gesture for each media start.

Widevine availability and media-key creation do not establish license acceptance,
album navigation, audible output, or Steam Deck compatibility. These require a
signed-in trial of the exact candidate. The user's successful VIDAA playback in
Mac Chrome is an external observation, not a Linux candidate test.

Reference: [official ECS components API](https://github.com/castlabs/electron-releases/blob/v44.10.1%2Bwvcus/docs/api/components.md).
