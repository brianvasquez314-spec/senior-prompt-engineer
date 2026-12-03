import { atom, read, update } from 'claude-code'
import type { EngineInterface as Api, Register } from 'claude-code'

import type { Draft, InsightsTurn, Settings } from '../types'

const PANE = 'senior-prompt-engineer'
const TITLE = 'Senior Prompt Engineer'

// Who improves your prompts. Full ids, so the pick is exact.
const MODELS: Record<string, { id: string; label: string; note: string }> = {
  haiku: { id: 'claude-haiku-5-5', label: 'Haiku 5.5', note: 'fastest · cheapest' },
  sonnet: { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', note: 'balanced' },
  opus: { id: 'claude-opus-5-5', label: 'Opus 5.5', note: 'deep · costly' },
  fable: { id: 'claude-fable-5-2', label: 'Fable 5.2', note: 'strongest · most costly' },
}
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const

const DEFAULT_SETTINGS: Settings = {
  improveChat: false,
  usePlaybook: true,
  autoClose: false,
  useKb: false,
  model: 'sonnet',
  effort: 'medium',
  quiet: true,
  collapsed: false,
}
const EMPTY: Draft = {
  status: 'idle',
  kind: 'first',
  original: '',
  improved: '',
  goal: '',
  message: '',
  active: false,
  lastOrigin: '',
  lastAnswer: '',
}

const settings = atom({ plugin: 'senior-prompt-engineer', key: 'settings' } as const, DEFAULT_SETTINGS, {
  shape: 'settings-5',
})
// Text of the in-between notes Claude wrote next to tool calls, so the chat can hide them.
const turnActive = atom({ plugin: 'senior-prompt-engineer', key: 'turnActive' } as const, false)
const progress = atom({ plugin: 'senior-prompt-engineer', key: 'progress' } as const, [] as string[], {
  shape: 'progress-1',
})
// Panel-side state that needs no redraw: notes typed, and whether a button's work is running.
let notesText = ''
let running = false
const norm = (t: string) => t.replace(/\s+/g, ' ').trim()
const draft = atom({ plugin: 'senior-prompt-engineer', key: 'draft' } as const, EMPTY, { shape: 'draft-3' })

// Settings saved by a version before 0.2.0 had a three-way "mode". Only "rewrite" did anything
// the buttons do not do, so it becomes the improveChat checkbox; the closing self-check was
// always on then, so it stays on for those who had it.
export function migrateSettings(saved: unknown): Partial<Settings> {
  if (!saved || typeof saved !== 'object') return {}
  // strictImprove was a checkbox until 0.2.2; it is a button now, so the saved value is dropped.
  const { mode, strictImprove: _old, ...rest } = saved as Record<string, unknown>
  const out = rest as Partial<Settings>
  if (mode !== undefined) {
    if (out.improveChat === undefined) out.improveChat = mode === 'rewrite'
    if (out.autoClose === undefined) out.autoClose = true
  }
  return out
}

// The coach's role. It only ever sees the text this mod hands it:
// $.model.complete has no tools, no files and no chat history of its own.
const COACH = `You are a senior prompt engineer AND a senior software engineer.
You never write code and never touch files. You only write the instruction that another AI (the "executor", a coding agent working in the user's project) will receive.

Rules:
- Keep the user's intent exactly. Never invent features or tasks they did not ask for.
- Turn rough requests into a clear, numbered task list with acceptance criteria.
- Add the engineering checks a senior engineer would require: read the existing code first, do not refactor what was not asked, run build/tests, check mobile/tablet/desktop for UI work, verify before claiming done.
- Ask the executor to end with a short REPORT block: Done / Not done / Files changed / Verification (commands + results) / Questions.
- If the user's rules or knowledge base are provided, follow them and do not contradict them.
- Write in the same language the user wrote in.
- Output ONLY the final prompt text. No preamble, no explanation, no quotes.`

// "Improve the text you sent (no inspiration or extra things)": a light edit only.
const STRICT = `You are a careful copy editor. You never write code and never touch files.
You receive a message the user wants to send to a coding agent. Return the same message with ONLY these fixes:
- spelling and orthography,
- the structure of the instructions (clear sentences, lists where the user already listed things),
- the order the instructions are presented in (a logical order).
Do NOT add anything: no new ideas, no extra requirements, no checks, no report format, no suggestions, no inspiration.
Do NOT remove anything the user wrote. Keep the meaning, the content, the tone and the language exactly.
Output ONLY the corrected message. No preamble, no explanation, no quotes.`

const NEXT = `The executor finished a round. Compare its final answer against the user's ORIGINAL goal.
Draft the NEXT instruction for the executor:
- Ask for proof (file + line, or command output) on anything claimed done without proof.
- Name every task from the original goal that the answer does not mention, and ask to finish it or explain the blocker.
- Ask for build/tests if not shown. Point out real UX or engineering gaps you notice.
- If everything is truly done and verified, output exactly: ALL DONE
Output ONLY the next prompt text (or ALL DONE).`


// What the person is typing in the panel. Kept here, not in state, so typing
// never races a redraw. A reload clears it; the stored draft stays.
let editing: string | undefined
// Why the last coach call failed, shown in the panel.
let lastError = ''

async function knowledge($: Api): Promise<string> {
  const parts: string[] = []
  let budget = 40000
  const add = (label: string, text: string) => {
    if (budget <= 0) return
    const cut = text.slice(0, Math.min(8000, budget))
    budget -= cut.length
    parts.push(`--- ${label} ---\n${cut}`)
  }
  try {
    const files: Array<[string, string]> = []
    const home = String((await $.env.get('HOME')) ?? '')
    const cwd = await $.session.cwd()
    if (home) files.push([`${home}/.claude/CLAUDE.md`, 'Global rules (CLAUDE.md)'])
    files.push([`${cwd}/CLAUDE.md`, 'Project rules (CLAUDE.md)'])
    try {
      for (const f of await $.fs.list(cwd)) {
        if (f.kind === 'file' && /\.(md|csv)$/i.test(f.name) && f.name !== 'CLAUDE.md') {
          files.push([`${cwd}/${f.name}`, f.name])
        }
      }
    } catch {}
    for (const [path, label] of files) {
      try {
        if (await $.fs.exists(path)) {
          const t = await $.fs.read(path)
          if (typeof t === 'string') add(label, t)
        }
      } catch {}
    }
    const skills: string[] = []
    for (const dir of [home ? `${home}/.claude/skills` : '', `${cwd}/.claude/skills`]) {
      if (!dir) continue
      try {
        for (const s of await $.fs.list(dir)) if (s.kind !== 'file') skills.push(s.name)
      } catch {}
    }
    if (skills.length) add('Skills available to the executor', skills.join(', '))
  } catch {}
  return parts.join('\n\n')
}

// The playbook: the skill file this mod ships (skills/prompt-engineering/SKILL.md). People edit
// that file to change how prompts are written, with no code. Read once per load.
let playbookText: string | undefined
async function playbook($: Api): Promise<string> {
  if (playbookText !== undefined) return playbookText
  try {
    const raw = await $.fs.read(`${$.plugin.root}/skills/prompt-engineering/SKILL.md`)
    // Drop the skill's front matter: the coach needs the body only.
    playbookText = typeof raw === 'string' ? raw.replace(/^---\n[\s\S]*?\n---\n/, '').trim().slice(0, 12000) : ''
  } catch {
    playbookText = ''
  }
  return playbookText
}

// Never throws: a failure comes back as undefined.
async function ask($: Api, task: string, base: string = COACH): Promise<string | undefined> {
  try {
    const s = (await read($, settings)) as Settings
    const kb = s.useKb ? await knowledge($) : ''
    // The copy-editor (strict) step never gets the playbook: it must add nothing.
    const pb = base === COACH && s.usePlaybook ? await playbook($) : ''
    const withPb = pb ? `${base}\n\nPLAYBOOK (how to write the prompt):\n${pb}` : base
    const system = kb ? `${withPb}\n\nUSER RULES AND KNOWLEDGE BASE:\n${kb}` : withPb
    const r = await $.model.complete({
      model: MODELS[s.model]?.id ?? s.model,
      system,
      prompt: task,
      effort: s.effort ?? 'medium',
      maxTokens: 6000,
      timeoutMs: 180000,
    })
    if (r.isAnswered) {
      lastError = ''
      return r.text.trim()
    }
    lastError = r.reason === 'api-error' ? `API error ${String(r.status ?? '')}: ${String(r.error ?? '')}` : r.reason
    return undefined
  } catch (err) {
    lastError = `refused: ${String(err)}`
    return undefined
  }
}

// isLight: the copy-editor pass (spelling, structure, order; nothing added).
async function improveFirst($: Api, text: string, isLight = false): Promise<string | undefined> {
  if (isLight) return ask($, `Correct this message as instructed:\n\n${text}`, STRICT)
  return ask($, `Rewrite this rough request into the best possible instruction for the executor:\n\n${text}`)
}

async function openPane($: Api) {
  try {
    await $.ui.open({ id: PANE, title: TITLE })
  } catch {}
}
// Collapse hides the whole panel, so the chat takes its width back (the pane slides away to the
// side, as the app's own side panels do). A small button above the prompt brings it back.
async function toggleCollapsed($: Api, isCollapsed: boolean) {
  await saveSettings($, { collapsed: isCollapsed })
  if (!isCollapsed) return openPane($)
  try {
    await $.ui.close({ id: PANE })
  } catch {}
}

async function saveSettings($: Api, patch: Partial<Settings>) {
  const next = await update($, settings, (x): Settings => ({ ...(x as Settings), ...patch }))
  await $.store.set('settings', next)
}

// Sends exactly `text` as the person's own message. It becomes the goal the
// coach checks the next answers against.
async function send($: Api, text: string, isNewGoal: boolean) {
  if (!text.trim()) return
  editing = undefined
  const r = await $.prompt.submit({ text, asUser: true })
  if (r.drop !== undefined) {
    await update($, draft, (x): Draft => ({ ...x, status: 'error', message: `Not sent: ${r.drop}` }))
    return
  }
  await update($, draft, (x): Draft => ({
    ...x,
    status: 'idle',
    message: 'Sent to Claude.',
    improved: '',
    active: true,
    goal: isNewGoal ? text : x.goal,
  }))
}

// ── Cache advice + context: optional, from the companion session-insights mod ──
// Its live record is read from that mod's own state, so the panel shows exactly what its band
// above the prompt shows. Without that mod (or before its first record) the line is not drawn.
const insightsTurn = { plugin: 'session-insights', key: 'turn' } as const
const insightsTick = { plugin: 'session-insights', key: 'tick' } as const
const MIN = 60_000
const HURRY_MS = 10 * MIN // warm but this close to going cold
type Rates = { input: number; read: number; w5: number; w1: number; exact: boolean }
const VERIFIED: Array<[RegExp, Rates]> = [
  [/opus-5-5/, { input: 4e-6, read: 0.2e-6, w5: 5e-6, w1: 8e-6, exact: true }],
]
const FALLBACK_INPUT: Array<[RegExp, number]> = [
  [/fable/, 15e-6],
  [/opus/, 4e-6],
  [/sonnet/, 3e-6],
  [/haiku/, 1e-6],
]
let prices: Record<string, Record<string, unknown>> | null = null
async function rates($: Api, model: string): Promise<Rates> {
  const v = VERIFIED.find(([re]) => re.test(model))
  if (v) return v[1]
  if (prices === null) {
    prices = {}
    try {
      const home = (await $.env.get('HOME')) ?? ''
      // Optional price table (LiteLLM format), if the person keeps one. Without it: the fallbacks below.
      const dir = (await $.env.get('WORKLOG_DATA_DIR')) ?? `${home}/.claude/worklog`
      const text = await $.fs.read(`${dir}/prix.json`)
      const parsed = JSON.parse(String(text))
      prices = (parsed?.modeles ?? parsed) as Record<string, Record<string, unknown>>
    } catch {
      prices = {}
    }
  }
  const key = Object.keys(prices).find(k => model.startsWith(k) || k.startsWith(model))
  const row = key ? prices[key] : undefined
  const num = (x: unknown) => (typeof x === 'number' && x > 0 ? x : NaN)
  const input = num(row?.input_cost_per_token)
  if (Number.isFinite(input)) {
    const read = num(row?.cache_read_input_token_cost)
    const w5 = num(row?.cache_creation_input_token_cost)
    const w1 = num(row?.cache_creation_input_token_cost_above_1hr)
    return {
      input,
      read: Number.isFinite(read) ? read : input * 0.1,
      w5: Number.isFinite(w5) ? w5 : input * 1.25,
      w1: Number.isFinite(w1) ? w1 : input * 2,
      exact: Number.isFinite(read),
    }
  }
  const hit = FALLBACK_INPUT.find(([re]) => re.test(model))
  const i = hit ? hit[1] : 4e-6
  return { input: i, read: i * 0.1, w5: i * 1.25, w1: i * 2, exact: false }
}
const usd = (n: number) => (n < 0.01 ? `$${n.toFixed(3)}` : `$${n.toFixed(2)}`)
const dur = (ms: number) => {
  const m = Math.max(0, Math.round(ms / MIN))
  return m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}` : `${m} min`
}

// The session-insights line (badge, cache time, next msg vs. if cold, context), as that mod draws it.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function insightsLine($: Api, Box: any, Text: any) {
  try {
    await $.state.get(insightsTick) // redraws on session-insights' own 30 s tick
    const { value } = await $.state.get(insightsTurn)
    if (!value) return null
    const t: InsightsTurn = value
    const left = t.ttlMs - ((await $.clock.now()) - t.at)
    const u = await $.session.usage()
    const pct = u.context?.percent ?? 0
    const ctx = u.context?.tokens ?? 0
    const r = await rates($, t.model)
    const warm = ctx * r.read
    const cold = ctx * (t.ttlMs > 5 * MIN ? r.w1 : r.w5)
    const word =
      pct >= 50 && left > 0
        ? { text: 'WRAP UP', color: 'yellow' }
        : left > HURRY_MS
        ? { text: 'KEEP GOING', color: 'green' }
        : left > 0
          ? { text: 'STILL OK TO RESUME', color: 'yellow' }
          : { text: 'FRESH LANE', color: 'red' }
    const ctxColor = pct >= 50 ? 'red' : pct >= 40 ? 'yellow' : undefined
    const Sep = () => <Text dimColor>  │  </Text>
    return (
      <Box key="insights" flexDirection="row" flexWrap="wrap">
        <Text bold inverse color={word.color}> {word.text} </Text>
        {left <= 0 ? <Text bold inverse color="blue"> RESUME </Text> : null}
        <Sep />
        <Text dimColor>cache </Text>
        <Text bold>{left > 0 ? `${dur(left)} left` : 'cold'}</Text>
        {ctx > 0 ? <Sep /> : null}
        {ctx > 0 ? <Text dimColor>next msg </Text> : null}
        {ctx > 0 ? <Text bold color="green">{usd(warm)}</Text> : null}
        {ctx > 0 ? <Text dimColor> · if cold </Text> : null}
        {ctx > 0 ? <Text bold color="red">{usd(cold)}</Text> : null}
        {ctx > 0 ? <Sep /> : null}
        {ctx > 0 ? <Text dimColor>context </Text> : null}
        {ctx > 0 ? <Text bold color={ctxColor}>{pct}%</Text> : null}
      </Box>
    )
  } catch {
    return null
  }
}

// "What should I ask next?": checks Claude's last answer against your goal. Runs only on click.
async function askNext($: Api) {
  if (running) return
  const d = await read($, draft)
  if (!d.lastAnswer) {
    await update($, draft, (x): Draft => ({ ...x, message: 'No answer from Claude yet to check.' }))
    return
  }
  running = true
  try {
    await update($, draft, (x): Draft => ({ ...x, status: 'thinking', message: '' }))
    const goal = d.goal || '(no goal recorded: judge the answer on its own)'
    const text = await ask($, `${NEXT}\n\nORIGINAL GOAL:\n${goal}\n\nEXECUTOR'S FINAL ANSWER:\n${d.lastAnswer.slice(-20000)}`)
    editing = undefined
    await update($, draft, (x): Draft =>
      !text
        ? { ...x, status: 'idle', message: `Could not draft the next question: ${lastError}` }
        : text === 'ALL DONE'
          ? { ...x, status: 'idle', improved: '', message: 'All done ✅: nothing left to ask.' }
          : { ...x, status: 'ready', kind: 'next', original: '', improved: text },
    )
  } finally {
    running = false
  }
}

// "Send Improved" and "Light Edit": improve the box's text and send it at once, with no review.
// isLight is the copy-editor pass. If improving fails, nothing is sent.
async function improveAndSend($: Api, text: string, isLight = false) {
  if (running || !text.trim()) return
  running = true
  try {
    await update($, draft, (x): Draft => ({ ...x, status: 'thinking', message: '' }))
    const better = await improveFirst($, text, isLight)
    if (!better) {
      editing = undefined
      await update($, draft, (x): Draft => ({
        ...x,
        status: 'error',
        improved: text,
        message: `Not improved, nothing sent: ${lastError}`,
      }))
      return
    }
    await send($, better, true)
  } finally {
    running = false
  }
}

// "Improve": improves the box's text and shows it in the box for review. Never sends.
async function improveOnly($: Api, text: string, isLight = false) {
  if (running || !text.trim()) return
  running = true
  try {
    await update($, draft, (x): Draft => ({ ...x, status: 'thinking', message: '' }))
    const better = await improveFirst($, text, isLight)
    editing = undefined
    await update($, draft, (x): Draft =>
      better
        ? { ...x, status: 'ready', kind: 'first', original: text, improved: better, message: '' }
        : { ...x, status: 'error', improved: text, message: `Not improved: ${lastError}` },
    )
  } finally {
    running = false
  }
}

// ── Closing self-check (optional, off unless turned on in Settings) ──
// Fires when the user has gone quiet, Claude is not working, the session is not marked done (no
// title starting with the done mark), and either the cache is cooling down (session-insights'
// record, under 10 min left) or the context has passed 50%. The cache reason asks once per idle
// stretch; the context reason asks once per session.
const selfCheck = atom({ plugin: 'senior-prompt-engineer', key: 'selfCheck' } as const, {
  done: false,
  asked: false,
  askedContext: false,
  lastUserAt: 0,
})
const IDLE_MS = 3 * MIN
const SELF_CHECK = `[Closing self-check, sent automatically by the Senior Prompt Engineer mod, not typed by the user]
The prompt cache is about to expire or the context has passed 50%, the user has been quiet for a while, and this session is not marked done.
If your instructions (CLAUDE.md) exempt this kind of session from closing or handing off (for example a lead or orchestrator session), answer in one line that it stays open, and do nothing else.
Otherwise wrap up now, following the user's own closing rules in CLAUDE.md where there are any. Do not wait for the user:
1. If this project has a closing skill or command, run it. With work still pending, run only its handoff steps and record the pending items where the project keeps them.
2. If anything is left to do (or the user may want to continue later), write a complete, self-contained resume prompt (goal, what is done, what is pending, files, the exact next step) and show it in one code block. If a tool that proposes a new session is available (for example mcp__ccd_session__start_session with initiation "own_initiative" and context "fresh"), also leave that prompt as a button, so the user opens the new, cheaper session when they choose.
3. If your rules give session titles a status mark, rename this session to its real state (done only with nothing pending).
Start no new work. Keep the reply short.`

export function shouldSelfCheck(x: {
  enabled: boolean
  done: boolean
  asked: boolean
  askedContext: boolean
  working: boolean
  idleMs: number
  cacheLeftMs: number
  contextPct: number
  userTurns: number
}): boolean {
  if (!x.enabled || x.done || x.asked || x.working || x.userTurns === 0 || x.idleMs < IDLE_MS) return false
  const cooling = x.cacheLeftMs > 0 && x.cacheLeftMs <= HURRY_MS
  return cooling || (x.contextPct >= 50 && !x.askedContext)
}

// Text framed as a tag or a bracketed notice is an automation's, never a person's typing.
const looksAutomated = (t: string) => /^\s*(<[a-z][\w-]*[\s>]|\[[^\]\n]{0,80}\bautomatically\b)/i.test(t)

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'prompt-engineer', description: 'Open the Senior Prompt Engineer panel' })
    await $.command.register({ name: 'coach', description: 'Open the Senior Prompt Engineer panel (short name)' })
    let startCollapsed = false
    try {
      const saved = await $.store.get('settings')
      if (saved && typeof saved === 'object') {
        const merged = await update($, settings, (x): Settings => ({ ...(x as Settings), ...migrateSettings(saved) }))
        startCollapsed = merged.collapsed === true
        // An older version's record is rewritten once, in today's form.
        if ('mode' in (saved as object)) await $.store.set('settings', merged)
      }
    } catch {}
    if (!startCollapsed) await openPane($)
    try {
      $.clock.every(60_000, async () => {
        try {
          const sc = await read($, selfCheck)
          const now = await $.clock.now()
          const { value } = await $.state.get(insightsTurn)
          const u = await $.session.usage()
          const s = (await read($, settings)) as Settings
          if (!s.autoClose) return
          const pct = u.context?.percent ?? 0
          const go = shouldSelfCheck({
            enabled: true,
            done: sc.done,
            asked: sc.asked,
            askedContext: sc.askedContext === true,
            working: await read($, turnActive),
            idleMs: sc.lastUserAt ? now - sc.lastUserAt : 0,
            cacheLeftMs: value ? value.ttlMs - (now - value.at) : 0,
            contextPct: pct,
            userTurns: await $.session.turns(),
          })
          if (!go) return
          await update($, selfCheck, x => ({ ...x, asked: true, askedContext: x.askedContext === true || pct >= 50 }))
          await $.prompt.submit({ text: SELF_CHECK })
        } catch {}
      })
    } catch {}
    return next(e)
  })

  // A title starting with the done mark means the session is done; any other title means it is not.
  on('tool.call', { tool: 'mcp__ccd_session_mgmt__set_session_title' }, async ($, e, next) => {
    const r = await next(e)
    try {
      const title = String((e.input as { title?: unknown } | undefined)?.title ?? '')
      await update($, selfCheck, x => ({ ...x, done: /^\s*\u2705/.test(title) }))
    } catch {}
    return r
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'prompt-engineer' }, async $ => {
    await toggleCollapsed($, false)
    return { text: 'Senior Prompt Engineer panel opened.' }
  })

  on('command.run', { command: 'coach' }, async $ => {
    await toggleCollapsed($, false)
    return { text: 'Senior Prompt Engineer panel opened.' }
  })

  // Step 1: your message, before Claude sees it. Whatever fails in here, the message still goes.
  on('prompt.submit', async ($, e, next) => {
    let text = e.text
    try {
      // The user wrote: a new idle stretch starts, and the closing self-check may ask again later.
      if (e.origin?.kind !== 'plugin') {
        try {
          const now = await $.clock.now()
          await update($, selfCheck, x => ({ ...x, asked: false, lastUserAt: now }))
        } catch {}
      }
      const s = (await read($, settings)) as Settings
      // No origin means the person's own prompt (PromptSubmitResult docs).
      const kind: string = e.origin?.kind ?? 'user'
      await update($, draft, (x): Draft => ({ ...x, lastOrigin: kind }))
      // Typed by a person: the terminal box, Remote Control, or the desktop app
      // (which may stamp 'sdk' or 'unclassified'). Never plugins, tasks or schedules,
      // and never a tag-framed or bracketed automatic notice.
      const typed = ['user', 'composer', 'bridge', 'sdk', 'unclassified'].includes(kind)
      // Without the checkbox the main chat is never touched: messages go as written,
      // attachments and @files included. Improving on request happens in the panel.
      if (s.improveChat && typed && !e.isMeta && !e.command && e.text.trim() && !looksAutomated(e.text)) {
        $.ui.status('Senior Prompt Engineer: improving…')
        const better = await improveFirst($, e.text)
        $.ui.status(undefined)
        if (better) text = better
        else $.ui.toast(`Senior Prompt Engineer could not improve it (${lastError}); sent your original.`)
        await update($, draft, (x): Draft => ({
          ...x,
          goal: text,
          original: e.text,
          active: true,
          message: better ? 'Last message was improved and sent.' : `Not improved: ${lastError}`,
        }))
      }
    } catch {
      text = e.text
    }
    return next(text === e.text ? e : { ...e, text })
  }).catch(($, e, next) => next(e))

  // Step 2: Claude finished; the coach drafts the next prompt.
  // Claude finished: only remember the answer for the "What should I ask next?" button. No model call here.
  on('turn.start', async ($, e, next) => {
    if (!e.agentId) await update($, turnActive, () => true)
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const out = await next(e)
    if (!e.agentId) await update($, turnActive, () => false)
    if (!e.agentId && e.reason === 'answer' && e.answer.trim()) {
      await update($, draft, (x): Draft => ({ ...x, lastAnswer: e.answer.slice(-20000) }))
    }
    return out
  })

  // Quiet chat: remember the notes Claude writes between tool calls.
  on('turn.step', async function* ($, e, next) {
    const r = yield* next(e)
    if (!e.agentId && r.answer && r.answer.trim() && r.toolUses.length > 0) {
      const t = norm(r.answer)
      await update($, progress, (x): string[] => [...x.filter(y => y !== t), t].slice(-300))
      try {
        const all = ((await $.store.get('progress')) as string[] | undefined) ?? []
        await $.store.set('progress', [...all.filter(y => y !== t), t].slice(-2000))
      } catch {}
    }
    return r
  })

  // Quiet chat: hide tool rows and the in-between notes; the final answer stays.
  on('ui.render', { component: 'ToolGroup' }, async ($, e, next) => {
    const s = (await read($, settings)) as Settings
    if (!s.quiet) return next(e)
    const { Box } = $.ui.resolve(e)
    return <Box display="none" />
  })
  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    const s = (await read($, settings)) as Settings
    if (!s.quiet) return next(e)
    const { Box } = $.ui.resolve(e)
    return <Box display="none" />
  })
  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    const s = (await read($, settings)) as Settings
    if (!s.quiet) return next(e)
    const notes = await read($, progress)
    const text = norm(e.props.text)
    let hide = notes.includes(text)
    if (!hide) {
      try {
        hide = (((await $.store.get('progress')) as string[] | undefined) ?? []).includes(text)
      } catch {}
    }
    if (!hide) return next(e)
    const { Box } = $.ui.resolve(e)
    return <Box display="none" />
  })

  // The person closed the panel with its own mark: same as Collapse, so the way back is shown.
  on('ui.close', async ($, e, next) => {
    const r = await next(e)
    try {
      if (e.id === PANE && e.origin.kind === 'person') await saveSettings($, { collapsed: true })
    } catch {}
    return r
  })

  // While the panel is hidden: one small button above the prompt opens it again.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const s = (await read($, settings)) as Settings
    if (!s.collapsed || e.props.hasSurvey) return next(e)
    const { Box, Button } = $.ui.resolve(e)
    return (
      <Box flexDirection="row">
        <Button key="pe-open" variant="secondary" onPress={() => void toggleCollapsed($, false)}>
          ‹ Prompt Engineer
        </Button>
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input, Select } = $.ui.resolve(e)
    const s = (await read($, settings)) as Settings
    const d = await read($, draft)
    const set = (patch: Partial<Settings>) => () => saveSettings($, patch)
    const current = () => editing ?? d.improved
    const busy = d.status === 'thinking'
    const hasDraft = d.status === 'ready' || d.status === 'error'
    const model = MODELS[s.model] ?? { id: s.model, label: s.model, note: '' }
    const effort = s.effort ?? 'medium'
    const insights = await insightsLine($, Box, Text)
    const working = await read($, turnActive)
    const collapseBtn = (
      <Button key="collapse" variant="secondary" onPress={() => void toggleCollapsed($, true)}>
        Collapse ›
      </Button>
    )
    const words = (t: string) => (t.trim() ? t.trim().split(/\s+/).length : 0)

    const state =
      busy
        ? { label: 'WRITING', color: 'warning' }
        : hasDraft
          ? { label: 'NEEDS YOU', color: 'claude' }
          : d.active
            ? { label: 'WATCHING', color: 'success' }
            : { label: 'READY', color: 'success' }

    const label = (text: string) => (
      <Text size="caption" weight="semibold" color="subtle">
        {text.toUpperCase()}
      </Text>
    )
    const chip = (key: string, isOn: boolean, text: string, onPress: () => unknown) => (
      <Button key={key} variant={isOn ? 'primary' : 'secondary'} onPress={onPress}>
        {text}
      </Button>
    )
    const check = (key: string, isOn: boolean, text: string, patch: Partial<Settings>) => (
      <Button key={key} variant="secondary" onPress={() => void saveSettings($, patch)}>
        <Text bold color={isOn ? 'claude' : 'subtle'}>{isOn ? '■' : '□'}</Text>
        <Text> {text}</Text>
      </Button>
    )
    const stat = (k: string, v: string) => (
      <Box key={`s-${k}`} flexDirection="column">
        <Text size="caption" color="subtle">{k}</Text>
        <Text size="footnote" weight="medium" tabular>{v}</Text>
      </Box>
    )

    return (
      <Box flexDirection="column" gap={1} padding={1}>
        {/* ── Header ─────────────────────────────── */}
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="row" justifyContent="space-between" alignItems="center">
            <Box flexDirection="row" gap={1} alignItems="center">
              <Text color="claude" size="heading">✦</Text>
              <Text size="heading" weight="semibold">{TITLE}</Text>
            </Box>
            <Box flexDirection="row" gap={1} alignItems="center">
              <Box borderStyle="round" borderColor={state.color} paddingX={1}>
                <Text size="caption" weight="semibold" color={state.color}>● {state.label}</Text>
              </Box>
              {collapseBtn}
            </Box>
          </Box>
          <Box flexDirection="row" gap={3} flexWrap="wrap">
            {stat('ENGINEER', `${model.label} · ${effort}`)}
            {stat('MAIN CHAT', s.improveChat ? 'auto-improved' : 'as written')}
            {stat('PLAYBOOK', s.usePlaybook ? 'on' : 'off')}
            {stat('KNOWLEDGE', s.useKb ? 'chat + KB files' : 'chat only')}
          </Box>
          {insights}
        </Box>

        {/* ── Draft ──────────────────────────────── */}
        {busy && (
          <Box borderStyle="round" borderColor="warning" padding={1} flexDirection="column" gap={1}>
            {label('In progress')}
            <Text color="subtle">
              {model.label} ({effort}) is rewriting your prompt…
            </Text>
          </Box>
        )}

        {/* The box is always drawn: it never depends on a draft or on work in progress. */}
        {(
          <Box flexDirection="column" gap={1} borderStyle="round" borderColor={hasDraft ? 'claude' : 'subtle'} padding={1}>
            <Box flexDirection="row" justifyContent="space-between">
              {label(!hasDraft ? 'Write a prompt' : d.kind === 'next' ? 'Suggested next step' : 'Improved prompt')}
              <Text size="caption" color="subtle" tabular>
                {d.kind === 'first' && d.original !== ''
                  ? `${words(d.original)} → ${words(current())} words`
                  : `${words(current())} words`}
              </Text>
            </Box>
            {hasDraft && d.message !== '' && <Text size="footnote" color="warning">⚠ {d.message}</Text>}
            {!hasDraft && (
              <Text size="footnote" color="subtle">
                {d.message !== '' ? `${d.message} ` : ''}
                {s.improveChat
                  ? 'Type here: Enter sends as written, the buttons improve it first. What you type in the main chat is improved and sent automatically.'
                  : 'Type here: Enter sends as written, the buttons improve it first. What you type in the main chat goes as written.'}
              </Text>
            )}
            <Input
              key="improved"
              rows={hasDraft ? 14 : 4}
              value={hasDraft ? d.improved : ''}
              placeholder={busy ? 'Working… you can keep typing.' : 'Type a prompt, then Enter'}
              onInput={v => {
                editing = v
              }}
              onSubmit={v => void send($, v, !hasDraft || d.kind === 'first')}
              submitLabel="send as written"
            />
            {hasDraft && (<Input
              key="notes"
              placeholder="＋ Add notes or dictate them, then Enter to merge…"
              rows={2}
              value=""
              onInput={v => {
                notesText = v
              }}
              onSubmit={async v => {
                if (!v.trim() || running) return
                running = true
                try {
                  const base = current()
                  notesText = ''
                  await update($, draft, (x): Draft => ({ ...x, status: 'thinking' }))
                  const merged = await ask(
                    $,
                    `Merge the user's extra notes into this draft prompt. Keep everything, remove duplicates, keep it clear. Output only the merged prompt.\n\nDRAFT:\n${base}\n\nUSER NOTES:\n${v}`,
                  )
                  editing = undefined
                  await update($, draft, (x): Draft => ({
                    ...x,
                    status: 'ready',
                    improved: merged ?? `${base}\n\nAlso:\n${v}`,
                    message: merged ? '' : 'Could not merge; your notes were added at the end.',
                  }))
                } finally {
                  running = false
                }
              }}
              submitLabel="merge"
            />)}
            {/* One group, always there: works whatever the mode, and never changes it. */}
            <Box key="actions" flexDirection="row" gap={1} flexWrap="wrap">
              <Button
                key="improve"
                variant="secondary"
                dimColor={busy || running}
                onPress={() => {
                  const text = (editing ?? (hasDraft ? d.improved : '')).trim()
                  if (busy || running || !text) {
                    if (!text) void update($, draft, (x): Draft => ({ ...x, message: 'Nothing to improve: type a prompt first.' }))
                    return
                  }
                  void improveOnly($, text)
                }}
              >
                {busy || running ? 'Working...' : 'Improve & Review'}
              </Button>
              <Button
                key="improve-send"
                variant="secondary"
                dimColor={busy || running}
                onPress={() => {
                  const text = (editing ?? (hasDraft ? d.improved : '')).trim()
                  if (busy || running || !text) {
                    if (!text) void update($, draft, (x): Draft => ({ ...x, message: 'Nothing to send: type a prompt first.' }))
                    return
                  }
                  void improveAndSend($, text)
                }}
              >
                {busy || running ? 'Working...' : 'Send Improved (no review)'}
              </Button>
              <Button
                key="improve-light"
                variant="secondary"
                dimColor={busy || running}
                onPress={() => {
                  const text = (editing ?? (hasDraft ? d.improved : '')).trim()
                  if (busy || running || !text) {
                    if (!text) void update($, draft, (x): Draft => ({ ...x, message: 'Nothing to send: type a prompt first.' }))
                    return
                  }
                  void improveAndSend($, text, true)
                }}
              >
                {busy || running ? 'Working...' : 'Light Edit'}
              </Button>
              {d.lastAnswer !== '' && !working && (<Button
                key="ask-next"
                variant="secondary"
                dimColor={busy || running}
                onPress={() => {
                  if (!busy && !running) void askNext($)
                }}
              >
                {busy || running ? 'Working...' : 'What should I ask next?'}
              </Button>)}
              {d.status === 'ready' && (<Button
                key="append"
                variant="secondary"
                dimColor={busy || !notesText.trim()}
                onPress={() => {
                  if (busy || !hasDraft || !notesText.trim()) return
                  const base = current()
                  const add = notesText.trim()
                  notesText = ''
                  editing = undefined
                  void update($, draft, (x): Draft => ({ ...x, improved: `${base}\n${add}`, message: '' }))
                }}
              >
                Add as new lines
              </Button>)}
            </Box>
            {hasDraft && (<Box flexDirection="row" gap={1} flexWrap="wrap">
              <Button key="approve" variant="primary" onPress={() => send($, current(), d.kind === 'first')}>
                ✓ Approve & send
              </Button>
              {d.kind === 'first' && d.original !== '' && (
                <Button key="original" variant="secondary" onPress={() => send($, d.original, true)}>
                  ↩ Send my original
                </Button>
              )}
              <Button
                key="discard"
                variant="secondary"
                role="dismiss"
                onPress={() => {
                  editing = undefined
                  return update($, draft, (x): Draft => ({ ...EMPTY, lastOrigin: x.lastOrigin, message: 'Discarded.' }))
                }}
              >
                ✕ Discard
              </Button>
            </Box>)}
            {hasDraft && d.kind === 'first' && d.original !== '' && (
              <Box flexDirection="column" borderStyle="round" borderColor="subtle" borderDimColor paddingX={1}>
                {label('You wrote')}
                <Text size="footnote" color="subtle" maxLines={4} wrap="end">
                  {d.original}
                </Text>
              </Box>
            )}
          </Box>
        )}

        {/* ── Settings ───────────────────────────── */}
        <Box flexDirection="column" gap={1} borderStyle="round" borderColor="subtle" borderDimColor padding={1}>
          {label('Settings')}
          <Select
            key="sel-model"
            label="Engineer"
            value={s.model}
            options={Object.entries(MODELS).map(([k, m]) => ({ value: k, label: `${m.label} — ${m.note}` }))}
            onSelect={v => void saveSettings($, { model: v })}
          />
          <Select
            key="sel-effort"
            label="Effort"
            value={effort}
            options={EFFORTS.map(x => ({ value: x, label: x }))}
            onSelect={v => void saveSettings($, { effort: v as Settings['effort'] })}
          />
          <Select
            key="sel-kb"
            label="Knowledge"
            value={s.useKb ? 'on' : 'off'}
            options={[
              { value: 'on', label: 'Chat + KB files (CLAUDE.md · .md · .csv · skills)' },
              { value: 'off', label: 'Chat text only' },
            ]}
            onSelect={v => void saveSettings($, { useKb: v === 'on' })}
          />
          <Select
            key="sel-quiet"
            label="Chat"
            value={s.quiet ? 'quiet' : 'full'}
            options={[
              { value: 'quiet', label: 'Quiet — only my messages and final answers' },
              { value: 'full', label: 'Full — show every step' },
            ]}
            onSelect={v => void saveSettings($, { quiet: v === 'quiet' })}
          />
          {check('chk-chat', s.improveChat, 'Also improve what I type in the main chat', { improveChat: !s.improveChat })}
          {check('chk-playbook', s.usePlaybook, 'Use the prompt engineer playbook', { usePlaybook: !s.usePlaybook })}
          {check('chk-autoclose', s.autoClose, 'Ask Claude to wrap up when I go quiet', { autoClose: !s.autoClose })}
          <Text size="footnote" color="subtle">Effort: how hard it thinks. Higher is better, slower and uses more of your plan.</Text>
        </Box>

        {/* ── Footer ─────────────────────────────── */}
        <Box flexDirection="column">
          <Text size="caption" color="subtle">🎙 Dictate: press Fn twice (Mac dictation) in the chat box or any box here.</Text>
          {d.lastOrigin !== '' && <Text size="caption" color="subtle">last message source: {d.lastOrigin}</Text>}
        </Box>
      </Box>
    )
  })
}
