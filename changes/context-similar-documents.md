---
section: added
---

- **Briefs find documents your words don't match.** A context document whose keywords the work never uses (an issue saying "users can't log in" for a document about `auth`) now comes into the brief when its text is close in meaning to the work: after the keyword matches, at most three, within the same 12 summaries and 1,200 tokens. **Try a brief**, the New session strip and a session's Context tab mark these as similar to the work and show the score, so you still see why each document was sent.
  - **It runs on your machine.** The comparison uses a small language model that ships inside CodeFactory (about 8 MB, MIT licensed) and runs locally, so nothing is downloaded and nothing leaves your computer, including on a network with no internet access. If the model can't be read, briefs go back to matching keywords only. It reads English.
