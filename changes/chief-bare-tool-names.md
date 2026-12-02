---
section: fixed
---

- **Chief and the Assistants can use their tools on every agent.** Some agents name a CodeFactory tool by itself (`get_overview`) rather than with its server (`codefactory: get_overview`). A read-only Chief or Assistant then refused its own tools with "This session is read-only: this tool is not allowed", which the agent reported as cancelled. CodeFactory now tells the agent's policy the names of its tools, so they are recognised however the agent titles them.
