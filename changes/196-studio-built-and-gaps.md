---
section: changed
---
- Product Studio's check of what the new app has built is stricter: a capability counts as built only when every part has working code behind it across the services and the front end, partly built when only some parts do, and not built when the only code is reads, styling or stubs. Partly built capabilities are checked too. The code reads themselves are unchanged.
- Plan's gap check reads tests and back-end services found by a search of every app before it calls something missing, and a stub, a console log or a commented-out route alone no longer counts as missing.
