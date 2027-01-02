---
section: fixed
---

- **A long compare no longer runs the server out of memory.** Every save of a Product Studio record was sent whole to every open browser tab over the live connection, several times a second while a compare ran, and the server held those megabytes in the sockets' buffers until it ran out of memory. A tab now gets only which project changed (the newest change per project in each batch) and reads its view again, and a capability's progress is saved at most every 5 seconds.
- **Each running capability shows its provider.** A capability is given Claude or Copilot as it starts, so its row shows the tag at once, and calls started when another capability's call ends now still count as their own capability's, so they stay on its provider.
