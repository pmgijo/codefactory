---
section: fixed
---

- An Assistant or Chief whose context has grown past about 150k tokens is no longer woken for PR and session notices on the large conversation: with work in flight it is compacted first, and with nothing in flight it is started fresh, carrying over the person's latest messages, its last reply and its project notes.
- The wake-up text now tells an Assistant or Chief to act only on what needs action and to answer routine updates (a PR opened or merged, checks passing) in one line without tool calls.
