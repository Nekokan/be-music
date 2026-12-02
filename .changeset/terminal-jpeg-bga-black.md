---
'@be-music/player-terminal': patch
---

Make pure-black pixels in JPEG BGA layers transparent during BMS playback so the underlying BGA shows through.

Render RLE4 and RLE8 BMPs correctly in BGA by decoding their compressed pixels before applying the plane's transparency rules.

Show the subtitle and additional artist credits in gray next to the title and artist during gameplay.

Use white, yellow, green, blue, red, blue, green, yellow, and white for PMS notes from left to right in both 9-key layouts.
