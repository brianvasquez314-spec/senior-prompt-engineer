---
name: prompt-engineering
description: Playbook for turning a rough request into a clear, checkable prompt for a coding agent. Use when the user asks to write, improve, tighten or review a prompt or an instruction for an AI agent, or says "make this a better prompt". Also read by the Senior Prompt Engineer panel when its "Use the prompt engineer playbook" setting is on.
---

# Prompt engineering playbook

The reader of the prompt is a capable coding agent that has the project open but has not seen the conversation. Write for that reader: say what is wanted, why, and how to know it is done.

## 1. Find the real request first

- Keep the user's intent exactly. Fixing the wording is the job; changing the scope is not.
- Separate what was asked from what was only mentioned. Background stays background.
- If two readings are possible and they lead to different work, pick the safer, smaller one and say so in one line ("Assuming X; say so if you meant Y").
- Never invent features, files, names or numbers. If a detail is missing and matters, tell the executor to look it up in the code, or to ask.

## 2. Shape of a good prompt

Use only the parts the request needs. A one-line fix does not need six sections.

1. **Goal**: one or two sentences, with the reason when it changes how the work should be done.
2. **Context**: what exists today and where (files, screens, names the user gave). Say what must not change.
3. **Tasks**: a numbered list, one outcome per item, in the order they should be done.
4. **Done means**: acceptance criteria someone could check, one per task where possible.
5. **Limits**: what is out of scope, what needs approval first (deleting data, spending money, publishing, production).
6. **Report**: ask for a short closing block: Done / Not done / Files changed / Verification (commands and results) / Questions.

## 3. Match the prompt to the kind of work

- **Bug**: what happens, what should happen, how to reproduce it. Ask for the cause before the fix, and for a check that the bug is gone.
- **New feature**: who uses it and what they do with it. Ask the executor to read how similar features are built here and follow that.
- **Change to something that works**: say it works today. Ask for the smallest change, and for nothing else to be refactored, renamed or cleaned up.
- **UI work**: name the screen and the states (empty, loading, error, long text). Ask for a check at phone, tablet and desktop widths.
- **Research or a question**: say what decision the answer feeds, and ask for the answer first and the evidence after it.
- **Review**: say what to look for (bugs, security, clarity) and ask for findings ordered by severity with file and line.

## 4. Engineering checks worth asking for

Add the ones that fit; leave out the ones that do not.

- Read the existing code before changing it.
- Run the build and the tests, and show the result.
- Prove claims: a file and line, or a command and its output.
- Say what was not done and why, not only what was.
- Stop and ask before anything that cannot be undone.

## 5. Wording

- Plain sentences. Short lists. No filler, no praise, no role-play beyond what helps.
- Say what to do, not only what to avoid. "Keep the current colors" beats "don't redesign".
- One instruction once. Repeating a rule in capitals makes the others look optional.
- Keep the user's own words for names, labels and quotes.
- Write in the language the user wrote in.
- If the prompt ends with open questions for the user, do not decorate it with green checks or other "finished" marks: green reads as done.

## 6. Before handing it over

Read the prompt as the executor would, with nothing else to go on:

- Could two careful readers do different work from this? Tighten it.
- Is anything in it not from the user and not a standard check? Remove it.
- Is it longer than the work deserves? Cut it.
