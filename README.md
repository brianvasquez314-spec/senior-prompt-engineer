# Senior Prompt Engineer

A panel for **Claude Code Desktop** (the Code tab of the Claude desktop app) that sits beside the chat. You type a rough request, a second model rewrites it into a clear prompt (numbered tasks, acceptance criteria, a closing report), and you decide what gets sent: the improved version, your edit of it, or your original.

<p align="center"><img src="docs/panel.png" alt="The Senior Prompt Engineer panel: a box to type a prompt, buttons to improve it, and the settings" width="520"></p>

It is built and tested for Claude Code Desktop users. It is a mod: a Claude Code plugin made of one hooks module. Nothing runs outside Claude Code, and there are no accounts or keys to set up.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install senior-prompt-engineer --marketplace brianvasquez314-spec/senior-prompt-engineer
```

Or from a shell:

```
claude plugin install senior-prompt-engineer --marketplace brianvasquez314-spec/senior-prompt-engineer
```

In the desktop app: click + next to the prompt box, then Plugins, Add marketplace with `brianvasquez314-spec/senior-prompt-engineer`, then Add plugin.

The panel opens when a session starts. **Collapse** hides it so the chat gets the full width; a small **‹ Prompt Engineer** button above the prompt box brings it back. `/prompt-engineer` (or `/coach`) opens it again.

## How to use it

Type in the panel's box, then pick one:

| Action | What happens |
| --- | --- |
| **Enter** | Sends exactly what you typed. No model call. |
| **Improve & Review** | Rewrites your text and shows it in the box. Nothing is sent until you press **Approve & send**. You can edit it first, add notes, send your original instead, or discard it. |
| **Send Improved (no review)** | Rewrites your text and sends it at once. If the rewrite fails, nothing is sent. |
| **Light Edit** | Fixes spelling, structure and order, adds nothing, and sends it at once. The playbook is not used. If the edit fails, nothing is sent. |
| **What should I ask next?** | After Claude answers, compares the answer with your goal and drafts the follow-up: missing tasks, claims without proof, tests not shown. Runs only when you click it. |

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| Engineer | Sonnet 5.5 | The model that rewrites your prompts: Haiku 5.5, Sonnet 5.5, Opus 5.5 or Fable 5.2. |
| Effort | medium | How hard that model thinks. Higher is slower and uses more of your plan. |
| Knowledge | Chat text only | "Chat + KB files" also gives the rewriting model your rules and project files. See "What it reads and sends" below. |
| Chat | quiet | Quiet hides tool rows and the short notes Claude writes between tool calls, leaving your messages and the final answers. Full shows everything. |
| Also improve what I type in the main chat | off | On: messages typed in the normal chat box are rewritten and sent without a review. If the rewrite fails, your original is sent. |
| Use the prompt engineer playbook | on | Adds the playbook in `skills/prompt-engineering/SKILL.md` to the rewriting model's instructions. Edit that file to change how prompts are written. |
| Ask Claude to wrap up when I go quiet | off | See "The wrap-up message" below. |

Settings are saved and apply to every session.

## The playbook is also a skill

`skills/prompt-engineering/SKILL.md` is a normal Claude Code skill, so Claude itself can use it when you ask it to write or improve a prompt, with or without the panel.

## What it reads and sends

Read this before turning things on.

- **Every rewrite is a model call** on your Claude plan, made with the model and effort you picked. It receives the text you typed and the instructions in this mod.
- **Knowledge, when on**, also sends the rewriting model: your global `~/.claude/CLAUDE.md`, the project's `CLAUDE.md`, every `.md` and `.csv` file in the top level of the project folder (up to 8,000 characters each, 40,000 in total), and the names of your installed skills. Leave it off in a folder whose files you would not paste into a chat.
- **What should I ask next?** sends your goal and the last 20,000 characters of Claude's final answer.
- **Quiet chat** keeps the text of Claude's in-between notes in the plugin's local store on your machine (the most recent 2,000), so it can keep hiding them after a restart. They are not sent anywhere.
- Nothing is sent to any server other than the model calls above.

## The wrap-up message

Off by default. When on, the mod sends one message to Claude on your behalf, saying to wrap up the session and leave a prompt for resuming it later. It is sent only when all of these are true: you have been quiet for 3 minutes, Claude is not working, the session title does not start with ✅, and either the prompt cache is about to expire or the context has passed 50%. Past 50% it is sent once per session. It uses a turn of your plan.

The cache part needs a companion mod that records when the cache expires (it reads the state `session-insights.turn`). Without one, only the 50% rule applies, and the cache line in the panel's header is not shown.

## Develop

```
claude plugin validate .
claude plugin test .
```

## License

MIT
