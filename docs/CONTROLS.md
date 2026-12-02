# Controls

The host translates standard-mapped gamepad input into the key bindings used by the original TV interface. These mappings have offline simulated-controller tests; actual Steam Deck/controller behavior is still awaiting a hardware test.

| Controller | TV action |
| --- | --- |
| D-pad / left stick | Move focus |
| A | Select |
| B | Back |
| X | Toggle queue |
| LB | Previous track |
| RB | Next track |

Y, Start, guide, triggers and right-stick buttons have no additional host action assigned.

| Keyboard | TV action |
| --- | --- |
| Arrow keys | Move focus |
| Enter | Select |
| Page Up | Next track |
| Page Down | Previous track |
| F11 | Toggle host fullscreen |
| Ctrl+, | Return to local setup |

Focus must be inside the visible application. On connection or after focus returns, release all buttons and return the left stick to neutral before navigating. Direction keys repeat after a short hold; action buttons fire on a press/release edge. Losing focus, hiding the page or disconnecting the controller releases held keys.

The first available standard-mapped controller is used. Steam Input must expose a gamepad mapping for this path; a desktop mouse/keyboard layout behaves differently.

The remotely served interface decides what each action does on a given screen. Input translation does not itself complete pairing, grant account access or start playback.
