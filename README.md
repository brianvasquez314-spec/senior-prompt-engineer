# Senior Prompt Engineer

<p align="center"><img src="docs/no-more-vibe-coders.png" alt="Comic panel with a speech bubble that says: No more vibe coders." width="560"></p>

Hi, I'm Brian Vasquez, CEO of [ZeusSEO](https://zeuseo.com), a tool built for people who work in SEO, local SEO and paid ads. Today I'm sharing one of our own tools as open source, to help people who vibe code improve their skills and prompt like a true expert.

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

## Agents at work

The header shows **AGENTS**: how many agents are working right now and how many workflows they belong to. Press **Agents working**, just above Settings, to see their names. Subagents and teammates come from Claude Code's own list; a workflow's agents are counted from the moment they start until their turn ends. The count refreshes every 15 seconds and whenever a turn starts or ends.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| Engineer | Sonnet 5.5 | The model that rewrites your prompts: Haiku 5.5, Sonnet 5.5, Opus 5.5 or Fable 5.2. |
| Effort | medium | How hard that model thinks. Higher is slower and uses more of your plan. |
| Knowledge | Chat text only | Pick a project and the rewriting model also gets the parts of its rules and files that bear on your prompt. See "Knowledge" below. |
| Chat | quiet | Quiet hides tool rows and the short notes Claude writes between tool calls, leaving your messages and the final answers. Full shows everything. |
| Also improve what I type in the main chat | off | On: messages typed in the normal chat box are rewritten and sent without a review. If the rewrite fails, your original is sent. |
| Use the prompt engineer playbook | on | Adds the playbook in `skills/prompt-engineering/SKILL.md` to the rewriting model's instructions. Edit that file to change how prompts are written. |
| Ask Claude to wrap up when I go quiet | off | See "The wrap-up message" below. |
| Let the buttons answer, propose & decide | on | The improve buttons do more than reword. They are shown Claude's last reply, so they answer the questions it asked, pick between the options it offered, and ask it for proposals when a choice matters. They decide values that can be edited later, prices and other billing settings included. They never decide real spending (a purchase, a charge, a refund), sign-ins, deleting data, publishing or anything that cannot be undone: those are listed under "Needs your call". With Knowledge on, your project's own rules can move that line either way. With nothing typed, **Improve & Review** drafts the reply to Claude's last message. Light Edit is never affected. |
| Ask Claude to list my requests & status | off | Adds one line to each message you send (from the chat or the panel) asking Claude to end its answer with every request you have made in the session and its status: done, in progress, pending or blocked. The line is visible in your message. |
| Ask Claude to work in parallel, no collisions | off | Adds one line to each message you send asking Claude to split independent work across subagents, workflows or separate sessions, to give each one its own files so no two touch the same thing, and to say who owns what before starting. Small or dependent work is still done in one go. The line is visible in your message. |

Settings are grouped in three sections that start closed: **Options** (the dropdowns), **Checkboxes** and **Projects**. Press a section's name to open or close it. Settings are saved and apply to every session.

## Knowledge: your project's rules and files

Set **Knowledge** to "Chat + KB", and choose which project it reads in the **Project** list in the Projects section of Settings (choosing a project turns Knowledge on):

- **This session's folder (automatic)**: the folder the session was opened in.
- **A named project**: press **Find my projects** to list the folders you have used Claude Code in that have a rules file (`CLAUDE.md`, `AGENTS.md`, `START_HERE.md` or `RULES.md`; folders on a USB drive count too), plus every folder your main `~/.claude/CLAUDE.md` points to, or type any folder's full path in "Add a project folder" (a USB or synced cloud folder works, as long as it is a folder on this computer).

How it works:

1. **Scan.** The mod lists every `.md` and `.csv` file in the project, subfolders included, plus your skills and your global `~/.claude/CLAUDE.md`. For each it notes the headings (md), the description (skills) or the column names (csv). Hidden folders, `node_modules`, build output and the like are skipped, and so is any folder or file whose name says it holds secrets (credentials, passwords, tokens, keys, `.env`); the list stops at 400 files. The scan is redone after a day, or when you press **Scan files**.
2. **Pick.** For each prompt, the rewriting model is shown your prompt and that list, and names the files that apply (at most 8). A small knowledge base (under 30,000 characters) skips this step and is sent whole.
3. **Read.** Only the matching sections (md) or rows (csv) of those files are added to the model's instructions, up to 40,000 characters per prompt.

The panel shows **Read for the last prompt**: each file used and how much of it. From there you can mark a file **Always** (sent with every prompt) or **Never** (left out even if picked).

**What should I ask next?** uses the same steps, so its follow-up questions can come from your project's own rules.

**Suggested engineer.** The panel suggests a model from the size of the knowledge base: Haiku 5.5 for a small one, Sonnet 5.5 once there are 40 files or 100,000 characters to choose among. It never suggests Opus or Fable; pick those yourself when a prompt is worth the cost.

The list of files and your Always/Never choices are kept per computer. A second computer scans once on its own.

## The skills that come with it

Three normal Claude Code skills ship in `skills/`. Claude can use each one with or without the panel, and you can edit them to fit how you work.

| Skill | What it is for |
| --- | --- |
| `prompt-engineering` | The playbook for turning a rough request into a clear, checkable prompt. Also read by the panel when "Use the prompt engineer playbook" is on. |
| `session-naming` | One way to title sessions so the sidebar tells you the truth: a status mark first (active, waiting, blocked, done), then what the session is about. |
| `session-handoff` | What Claude writes when a session ends with work left: a prompt a fresh session can act on without the old conversation. |

## What it reads and sends

Read this before turning things on.

- **Every rewrite is a model call** on your Claude plan, made with the model and effort you picked. It receives the text you typed and the instructions in this mod.
- **Knowledge, when on**, adds one more model call per prompt (the pick), which is sent your prompt and the list of file names with their headings or column names. The rewrite call then also gets the picked parts of those files, up to 40,000 characters. To find your projects the mod reads the folder names in `~/.claude.json` and the paths named in your `~/.claude/CLAUDE.md`, both on your machine. Leave Knowledge off for a folder whose files you would not paste into a chat.
- **Answer, propose & decide, when on**, sends the last 8,000 characters of Claude's last reply along with your text.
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
