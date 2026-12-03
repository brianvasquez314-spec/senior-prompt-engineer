---
name: session-handoff
description: Closes a session cleanly and writes a handoff prompt a fresh session can act on with no access to this conversation. Use when the user says to wrap up, close, hand off or continue in a new session, when the context is filling up, or when a session is about to go quiet with work still open.
---

# Session wrap-up and handoff

The reader of a handoff is a capable agent that has the project open and has never seen this conversation. Everything it needs must be in the handoff or in a file the handoff names.

## Before writing it

1. Finish or safely stop the step in progress. Leave nothing half-edited.
2. Check what you are about to call done: run it, open it, read it back. Say plainly what was not checked.
3. Put every open item where the project keeps its open work (its backlog, tickets or pendings file). The handoff points there; it is not the only copy.
4. If the user has their own closing routine (a CLAUDE.md rule or a closing skill), follow that first. This file fills the gaps.

## What the handoff prompt holds

Write it as one block the user can paste, in this order:

1. **Goal**: the original request in the user's words, and how to tell it is met.
2. **Done and checked**: what is finished, with how each item was verified.
3. **Done, not checked**: finished but not seen working. Name the missing check.
4. **Open**: each remaining item with its next exact action, in the order to do them.
5. **Waiting on the user**: what only they can do, as the smallest possible step.
6. **Decisions made**: the choice, the reason, and whether it is easy to undo. Mark assumptions as assumptions.
7. **Where things are**: files changed, branch, commands that matter, links. Paths in full.
8. **Known problems and traps**: what failed, what was tried, what not to repeat.

## Rules

- No "see above" and no "as discussed": the new session cannot see above.
- Facts and guesses are kept apart. A guess is labelled.
- Never report something as finished that was not done and checked.
- Never put passwords, keys or tokens in a handoff. Name where they live instead.
- Keep it short enough to read in two minutes; long detail goes in the project's files, with the path given.
- After delivering the prompt, rename the session to its true state (see the session-naming skill).
