---
section: removed
---

- **Network access is gone.** You could turn it on to open CodeFactory from a phone or tablet with a password. It needed the device to reach your computer directly, which many networks don't allow, and a password beside the install token was a second way in. CodeFactory now only ever listens on this computer (127.0.0.1). Settings › Network access, the `codefactory password` and `codefactory network` commands, the sign-in page and its QR codes are removed. A `remote-access.json` from an earlier version is left in place and stays off-limits to agents; you can delete it.
