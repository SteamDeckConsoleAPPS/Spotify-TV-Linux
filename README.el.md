# Spotify TV για Linux

Η αυθεντική τηλεοπτική διεπαφή του Spotify σε Linux host, για μουσική από τον καναπέ.

**Λειτουργικό preview.** Η υλοποίηση ανοίγει το δημόσιο VIDAA frontend του Spotify με προετοιμασμένο playback runtime πριν από τη σύνδεση. Αναπαραγωγή και συμβατότητα συσκευών πρέπει να ελέγχονται σε κάθε πακεταρισμένο preview.

[English](README.md) · [Όλα τα apps](https://github.com/SteamDeckConsoleAPPS) · [Releases](https://github.com/SteamDeckConsoleAPPS/Spotify-TV-Linux/releases)

<!-- release-status:start -->
**AppImage:** [Λήψη preview από τα Releases](https://github.com/SteamDeckConsoleAPPS/Spotify-TV-Linux/releases). Το διαθέσιμο preview είναι για Linux x86_64· έλεγξε την έκδοση και τα SHA-256 checksums πριν τη δοκιμή.
<!-- release-status:end -->

## Δυνατότητες

- Αυθεντικό VIDAA TV frontend που φορτώνεται δυναμικά, χωρίς εισαγωγή LG bootstrap.
- Electron for Content Security και κανονική αρχικοποίηση των native playback components.
- Μόνιμη ιδιωτική συνεδρία και μία πραγματική επανεκκίνηση αν τη ζητήσει η καταχώριση component.
- Fullscreen εκκίνηση, αναλογικό 16:9 UI, πληκτρολόγιο και μετάφραση standard χειριστηρίου.
- Δεν περιλαμβάνονται λογαριασμός, cookies, token χρήστη ή μυστικό TV εφαρμογής.

## Εικόνες εφαρμογής

<table>
<tr><td width="50%"><img src="docs/screenshots/spotify-tv-welcome.png" alt="Αυθεντικό Spotify TV welcome — προηγούμενη καταγραφή Linux." width="480" /><br />Αυθεντικό Spotify TV welcome — προηγούμενη καταγραφή Linux.</td><td width="50%"><img src="docs/screenshots/spotify-tv-home-focused.png" alt="Αυθεντική αρχική Spotify TV με ένδειξη επιλογής." width="480" /><br />Αυθεντική αρχική Spotify TV με ένδειξη επιλογής.</td></tr>
<tr><td width="50%"><img src="docs/screenshots/spotify-tv-home-device-status.png" alt="Αυθεντική αρχική Spotify TV και κατάσταση συσκευής." width="480" /><br />Αυθεντική αρχική Spotify TV και κατάσταση συσκευής.</td></tr>
</table>

## Δοκιμή σε Steam Deck / Linux

Κατέβασε το AppImage από τα Releases όταν υπάρχει ελεγμένο asset, κάνε το εκτελέσιμο και άνοιξέ το πρώτα στο Desktop Mode. Πρόσθεσέ το στο Steam ως native Linux non-Steam game, **χωρίς Proton**. Ακολούθησε τις κανονικές οθόνες σύνδεσης της υπηρεσίας. Για το πρώτο setup χρειάζεται internet· ορισμένα playback runtimes ζητούν μία επανεκκίνηση.

Αν δεν υπάρχει FUSE, το `--appimage-extract-and-run` είναι η εναλλακτική των AppImages που το υποστηρίζουν. Κράτησε ενεργό το sandbox. Η φυσική δοκιμή κάθε app/έκδοσης/handheld παραμένει ξεχωριστή από την επιβεβαίωση λειτουργίας σε development PC.

## Χειρισμός

D-pad / αριστερός μοχλός → βελάκια · A → Enter · B → πίσω όπου υποστηρίζεται · F11 → fullscreen. Η συμπεριφορά φυσικού χειριστηρίου εξαρτάται από app και build.

## Έλεγχοι και όρια

Η συλλογή περιλαμβάνει προηγούμενες καταγραφές TV UI· το τρέχον preview χρησιμοποιεί το δημόσιο VIDAA entry. Οι προηγούμενοι τεχνικοί έλεγχοι επιβεβαίωσαν την αρχικοποίηση των components αναπαραγωγής. Η μουσική με ήχο χρειάζεται νέο έλεγχο μετά από καθαρή εγκατάσταση· η αρχικοποίηση από μόνη της δεν αποτελεί μέτρηση ακουστού αποτελέσματος. Καθαρή εγκατάσταση, χειριστήριο σε φυσικό Deck, αλλαγή εξόδου ήχου και suspend/resume χρειάζονται περαιτέρω δοκιμές.

[Setup](docs/SETUP.md) · [Controls](docs/CONTROLS.md) · [Architecture](docs/ARCHITECTURE.md) · [Playback investigation](docs/PLAYER-INITIALIZATION.md) · [Roadmap](docs/ROADMAP.md)

<details>
<summary>Ανάπτυξη από τον πηγαίο κώδικα</summary>

Χρησιμοποίησε Node.js 22.12 ή νεότερο.

```sh
npm ci
npm test
npm run test:packaging
npm run check
npm start
npm run build:appimage
```

Launcher και builder επαληθεύουν τα καταγεγραμμένα runtime inputs. Το `--check` δεν ανοίγει παράθυρο, δεν δημιουργεί προφίλ και δεν κάνει αίτημα στην υπηρεσία.

</details>

## Άδεια και credits

Ο δικός μας κώδικας έχει [άδεια MIT](LICENSE). Τα [Castlabs ECS](https://github.com/castlabs/electron-releases) και [Electron](https://github.com/electron/electron) παρέχουν το runtime. Το Widevine λαμβάνεται ξεχωριστά από την επίσημη υπηρεσία components. Το interface, η υπηρεσία και η επωνυμία Spotify ανήκουν στη Spotify AB. Ανεξάρτητο community project του [SteamDeckConsoleAPPS](https://github.com/SteamDeckConsoleAPPS).
