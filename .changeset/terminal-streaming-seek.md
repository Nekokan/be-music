---
'@be-music/player-terminal': patch
---

Fix startup crashes on charts with streamed video BGA. Use the same decoder worker to prepare the initial video buffer, reach a requested start measure, and keep decoding during playback.
