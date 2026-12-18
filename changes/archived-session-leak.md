---
section: fixed
---

- **Failed sessions no longer keep running after they are archived.** A failed turn leaves its agent running so the next message reaches it, and a factory's **Stop now** skipped such sessions, while a runner restart could bring an archived one back. Stop now now stops failed sessions too, a runner restart never resumes an archived session, and the cleanup sweep stops any archived session whose agent still holds CodeFactory tool access, so agents and their tokens no longer pile up over a long factory run.
