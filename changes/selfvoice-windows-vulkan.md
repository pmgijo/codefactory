---
section: fixed
---

- **Faster Selfvoice dictation on Windows.** Windows x64 now ships a Vulkan build of Selfvoice's speech engine, which uses the graphics chip and the CPU's fast maths. The standard Windows build used neither and took about 10 seconds per spoken message. Selfvoice falls back to the standard engine on machines without Vulkan drivers, and the server log says which engine loaded.
