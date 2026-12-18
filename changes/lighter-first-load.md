---
section: changed
---

- **CodeFactory opens faster and stays smoother while agents stream.** The markdown renderer, with its parsers and code highlighter, now loads right after the first paint instead of with the app, so the first load is about 30% smaller (718 kB to 510 kB compressed). Transcript rows now re-render only when their own content changes, so a streaming reply no longer redraws every row on screen.
