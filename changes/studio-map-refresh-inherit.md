---
section: changed
---
- **The map follows a reconciled read.** `POST /api/projects/:id/studio/map/refresh` puts the map in line with the code read as it is, without reading again. A read entry renamed apart from a shared name now keeps its old map capability (id, features, epics and stories) under its new name, or the one a decision names with `inherits`. A same-job decision keeps the entry in the area its capability already lives in. Capabilities no entry names any more are kept and listed as "no longer in the code read" on Current apps.
