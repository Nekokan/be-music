---
'@be-music/player-node-audio': patch
---

Prevent native audio sources from accumulating during long Bun playback by feeding a persistent ScriptProcessor node through a PCM ring buffer. Node.js retains its existing audio backend.
