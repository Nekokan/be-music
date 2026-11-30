---
'@be-music/player-terminal': patch
---

Prevent video BGA from falling behind at startup by buffering frames before play and continuing the same decode against the chart clock. Use the decoder's stream duration in seconds so video BGA can play through its reported end.
