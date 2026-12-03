---
name: session-naming
description: Names and renames Claude Code sessions so the sidebar shows each session's real state at a glance. Use when the user asks to name, rename or tidy their sessions, when a session's state changes (work starts, it waits on the user, it is blocked, it is finished), or when a session is wrapped up or handed off.
---

# Session naming

A session title answers two questions without opening the session: what state is it in, and what is it about.

## The format

`<state> <topic>`

- **State** is one mark at the very front, and it must be true right now:
  - 🔄 active: work is going on.
  - ⏳ waiting: paused on the user (an answer, an approval, a sign-in). Say in the session what it waits for.
  - ⚠️ blocked: it cannot move, and not because of the user. Say what blocks it and what would unblock it.
  - ✅ done: everything asked is finished and checked, or the session was closed with a handoff prompt delivered and every open item written where the next session will find it.
- **Topic** is three to six plain words: the thing being worked on, then what is being done to it. "Checkout page price bug", not "Fixing stuff" and not a sentence.
- A session that coordinates other sessions says so in the topic ("Lead: site relaunch").
- If the user already uses marks for projects or areas, keep theirs after the state mark. Do not invent a second system.

## When to rename

- When real work starts: set 🔄.
- When the state changes: change only the mark. Keep the topic, so the user can still find the session.
- When the topic itself changed (the session moved to different work): change the topic too.
- At a handoff: the old session becomes ✅ in the same step the handoff prompt is delivered. The open work belongs to the next session.

## Rules

- Never mark ✅ while work is unfinished and unrecorded. Record it first, then rename.
- Never leave 🔄 on a session that has stopped. A stale mark is worse than none.
- Do not put names of people, clients or secrets in a title unless the user does so themself.
- Rename with the session-rename tool when there is one. If there is none, give the user the exact title to paste.
- A user's own naming rules, in their CLAUDE.md or said in the chat, win over this file.
