---
section: security
---

- **Node.js 24.5.0 or newer.** CodeFactory now needs Node.js 24.5.0 or newer: `codefactory` refuses to start on 24.0 to 24.4, and the Node.js row in setup and `codefactory doctor` says so. 24.5.0 is the first 24.x whose TLS offers hybrid post-quantum key exchange (`X25519MLKEM768`) by default, so connections to the agents' providers, npm and other services are protected against traffic recorded now and decrypted later.
