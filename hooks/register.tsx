import { atom, read, update } from 'claude-code'
import type { EngineInterface as Api, Register } from 'claude-code'

import type { AgentRow, AgentsLive, AutoState, Draft, InsightsTurn, KbFile, KbIndex, KbProject, KbRead, KbState, Settings } from '../types'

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
  kbOn: false,
  kbProject: 'auto',
  listRequests: false,
  parallel: false,
  auditMode: false,
  autoMode: false,
  decide: true,
  secOptions: false,
  secChecks: false,
  secProjects: false,
  secAgents: false,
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
  gen: 0,
}

const settings = atom({ plugin: 'senior-prompt-engineer', key: 'settings' } as const, DEFAULT_SETTINGS, {
  shape: 'settings-10',
})
// Text of the in-between notes Claude wrote next to tool calls, so the chat can hide them.
const turnActive = atom({ plugin: 'senior-prompt-engineer', key: 'turnActive' } as const, false)
const progress = atom({ plugin: 'senior-prompt-engineer', key: 'progress' } as const, [] as string[], {
  shape: 'progress-1',
})
// Panel-side state that needs no redraw: notes typed, and whether a button's work is running.
let notesText = ''
let running = false
// The folder path being typed in "Add a project folder".
let addText = ''
const norm = (t: string) => t.replace(/\s+/g, ' ').trim()
const draft = atom({ plugin: 'senior-prompt-engineer', key: 'draft' } as const, EMPTY, { shape: 'draft-4' })

// Settings saved by a version before 0.2.0 had a three-way "mode". Only "rewrite" did anything
// the buttons do not do, so it becomes the improveChat checkbox; the closing self-check was
// always on then, so it stays on for those who had it.
export function migrateSettings(saved: unknown): Partial<Settings> {
  if (!saved || typeof saved !== 'object') return {}
  // strictImprove was a checkbox until 0.2.2; it is a button now, so the saved value is dropped.
  // useKb was an on/off switch until 0.2.6: on reads the session's folder, as "Automatic" does now.
  const { mode, strictImprove: _old, useKb, ...rest } = saved as Record<string, unknown>
  const out = rest as Partial<Settings>
  // Until 0.3.1 one value held both "is knowledge on" and "which project" ('none' was off).
  if (out.kbOn === undefined) {
    if (out.kbProject === 'none') {
      out.kbOn = false
      out.kbProject = 'auto'
    } else if (out.kbProject !== undefined) out.kbOn = true
    else if (useKb !== undefined) {
      out.kbOn = useKb === true
      out.kbProject = 'auto'
    }
  }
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
- If project knowledge is provided, check the answer against it: ask about every rule or recorded decision the answer ignores or contradicts, naming the file it comes from.
- If everything is truly done and verified, output exactly: ALL DONE
Output ONLY the next prompt text (or ALL DONE).`


// What the person is typing in the panel. Kept here, not in state, so typing
// never races a redraw. A reload clears it; the stored draft stays.
let editing: string | undefined
// Why the last coach call failed, shown in the panel.
let lastError = ''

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
// query: the text the project's knowledge is picked for; without it no knowledge is read.
async function ask($: Api, task: string, base: string = COACH, query = '', extra = ''): Promise<string | undefined> {
  try {
    const s = (await read($, settings)) as Settings
    const kb = base === COACH && query && s.kbOn ? await knowledge($, query) : ''
    // The copy-editor (strict) step never gets the playbook: it must add nothing.
    const pb = base === COACH && s.usePlaybook ? await playbook($) : ''
    const withPb = `${pb ? `${base}\n\nPLAYBOOK (how to write the prompt):\n${pb}` : base}${extra ? `\n\n${extra}` : ''}`
    const system = kb
      ? `${withPb}\n\nPROJECT KNOWLEDGE (the parts of the user's rules and files that bear on this request; follow them, and name the rule or file when you rely on one):\n${kb}`
      : withPb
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
// "Let the buttons answer, propose & decide": the coach also acts for the user, as a senior
// engineer would, on what the coding agent last asked. Never the light edit, which adds nothing.
const ADVISOR = `BEYOND REWRITING. You also act for the user as their senior engineer. You are shown the coding agent's last reply, which may hold questions, options or a plan awaiting the user.
- Questions the agent asked that the user's message leaves open: answer them yourself. Choose what a careful senior engineer would: the option that fits the project's rules and knowledge, is the smallest that works, and can be undone. Write each as "Decision: <choice> (<reason in a few words>)".
- Where the agent offered options and the user picked none: pick one the same way, and say which.
- Where the request has more than one sound approach and the choice changes the result: ask the executor to propose 2 or 3 options with a recommendation before building. Where the choice is plain, decide.
- If the user's message is itself a question, keep it as a question to the executor and add what the answer must include to be useful (evidence, file and line, trade-offs).
- Be proactive: a value that can be edited later is yours to decide, money values included. Prices, plan limits, credit amounts, discounts and other billing settings in code or configuration are numbers someone can change afterwards: choose one, state it, and say it can be changed.
- NEVER decide what only the user can: actually spending or moving real money (a purchase, a charge, a refund, a paid plan or subscription), credentials or sign-ins, deleting data, publishing or releasing to production, anything that cannot be undone, or a personal preference you cannot infer. Tell the executor to stop and ask the user about those, and list them at the end of the prompt under "Needs your call:".
- The user's own rules, where PROJECT KNOWLEDGE gives them, set this line: if they say a kind of decision is to be made without asking, make it; if they say one is theirs alone, leave it to them.
- Do not invent facts about the project. A decision that rests on something you were not shown says so.
- If the user's message is empty, write the reply to the agent's last message on those rules alone.`

async function improveFirst($: Api, text: string, isLight = false): Promise<string | undefined> {
  if (isLight) return ask($, `Correct this message as instructed:\n\n${text}`, STRICT)
  const s = (await read($, settings)) as Settings
  const last = s.decide ? (await read($, draft)).lastAnswer : ''
  if (!s.decide || !last) {
    return ask($, `Rewrite this rough request into the best possible instruction for the executor:\n\n${text}`, COACH, text)
  }
  return ask(
    $,
    `Write the best possible instruction for the executor from the user's message, answering, proposing and deciding as instructed.\n\nUSER MESSAGE:\n${text.trim() || '(empty)'}\n\nLAST REPLY FROM THE CODING AGENT (context: it may hold questions or options awaiting the user):\n${last.slice(-8000)}`,
    COACH,
    text.trim() || last.slice(-2000),
    ADVISOR,
  )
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
  try {
    await $.store.set('settings', next)
  } catch {}
}

// ── Knowledge base: projects, a file index, and what each prompt needs from it ──
// A project is a folder. "Scan" lists its .md and .csv files (subfolders too) and its skills, and
// keeps a small index of them: path, size and headings or column names. Nothing leaves the machine
// then. For each prompt the coach is shown that index and names the files that apply; only the
// matching sections (md) or rows (csv) of those files go into its instructions.
const KB_SKIP_DIRS = new Set([
  'node_modules', 'dist', 'build', 'out', 'coverage', 'vendor', 'target', 'venv', '__pycache__',
  'worktrees', 'tmp', 'temp', 'logs', 'cache',
])
const KB_MAX_FILES = 400
const KB_MAX_DEPTH = 6
const KB_HEAD_BYTES = 3000
const KB_SEND_BUDGET = 40000 // characters of files per prompt
const KB_FILE_BUDGET = 9000 // characters of one file per prompt
const KB_ALL_UNDER = 30000 // a knowledge base this small is sent whole, with no picking step
const KB_STALE_MS = 24 * 60 * 60_000

const EMPTY_KB: KbState = { projects: [], info: null, read: [], pins: [], skips: [], busy: '', note: '' }
const kbState = atom({ plugin: 'senior-prompt-engineer', key: 'kb' } as const, EMPTY_KB, { shape: 'kb-2' })

// Folders and files whose name says they hold secrets are never listed, scanned or read.
export const looksSecret = (name: string) => /credential|secret|password|passwd|token|api[-_ ]?key|private[-_ ]?key|keychain|llavero|vault|\.env(\.|$)|\.pem$|id_rsa/i.test(name)

const baseName = (p: string) => p.replace(/\/+$/, '').split('/').pop() || p
const storeKey = (kind: string, root: string) => `${kind}:${root.replace(/[^A-Za-z0-9]+/g, '_').slice(-90)}:${root.length}`
const kchars = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))

// The headings of a markdown file, the description of a skill, or the columns of a csv: what the
// index says about a file so the coach can tell whether a prompt needs it.
export function headingsOf(kind: KbFile['k'], name: string, head: string): string[] {
  if (kind === 'csv') {
    const first = head.split(/\r?\n/)[0] ?? ''
    return first.split(/[,;\t]/).map(c => c.replace(/^"|"$/g, '').trim().slice(0, 30)).filter(Boolean).slice(0, 14)
  }
  const out: string[] = []
  if (/SKILL\.md$/i.test(name)) {
    const d = /^description:\s*(.+)$/m.exec(head)
    if (d?.[1]) out.push(d[1].trim().slice(0, 160))
  }
  for (const m of head.matchAll(/^#{1,3}\s+(.+)$/gm)) {
    if (out.length >= 8) break
    out.push((m[1] ?? '').trim().slice(0, 60))
  }
  return out
}

const STOP = new Set('this that with from have will your what when then than them they into also only make made must should would could need want please about there here does done just like some more most very over under each every other which while where been being were their these those and the for not are but you can all any our its out use add fix new see how why who has had was get got let put set run'.split(' '))
export function termsFrom(text: string): string[] {
  const seen = new Set<string>()
  for (const w of text.toLowerCase().split(/[^a-z0-9áéíóúñü_-]+/)) {
    if (w.length >= 3 && !STOP.has(w)) seen.add(w)
    if (seen.size >= 16) break
  }
  return [...seen]
}

// What of one file goes to the coach: all of a small file; of a large one, the sections (md) or
// rows (csv) that mention the terms, in the file's own order.
export function excerpt(kind: KbFile['k'], text: string, terms: string[], budget: number): string {
  if (text.length <= budget) return text
  const low = terms.map(t => t.toLowerCase()).filter(Boolean)
  const hits = (s: string) => {
    const l = s.toLowerCase()
    let n = 0
    for (const t of low) if (l.includes(t)) n++
    return n
  }
  if (kind === 'csv') {
    const lines = text.split(/\r?\n/)
    const header = lines[0] ?? ''
    const out = [header]
    let used = header.length
    const matched = lines.slice(1).filter(l => l.trim() && hits(l) > 0)
    const rows = matched.length ? matched : lines.slice(1, 12)
    for (const r of rows) {
      const cut = r.slice(0, 1200)
      if (used + cut.length + 1 > budget) break
      out.push(cut)
      used += cut.length + 1
    }
    if (matched.length === 0) out.push('(no row mentions the request: these are the first rows)')
    return out.join('\n')
  }
  const parts = text.split(/\n(?=#{1,4}\s)/)
  const scored = parts.map((body, i) => ({ i, body, score: i === 0 ? 0 : hits(body) }))
  const keep = new Set<number>()
  let used = 0
  const intro = (parts[0] ?? '').slice(0, 700)
  used += intro.length
  for (const s of [...scored].filter(x => x.score > 0).sort((a, b) => b.score - a.score)) {
    const len = Math.min(s.body.length, 3500)
    if (used + len > budget) continue
    keep.add(s.i)
    used += len
  }
  if (keep.size === 0) return text.slice(0, budget)
  const chosen = scored.filter(s => keep.has(s.i)).map(s => s.body.slice(0, 3500))
  return [intro, ...chosen].filter(Boolean).join('\n\n[...]\n\n')
}

// The coach's answer to "which files does this prompt need": JSON if it kept to it, else any
// numbers it wrote. Numbers are 1-based positions in the index it was shown.
export function parsePick(text: string, count: number): Array<{ i: number; terms: string[] }> {
  const out: Array<{ i: number; terms: string[] }> = []
  const add = (n: unknown, terms: unknown) => {
    const i = Number(n) - 1
    if (!Number.isInteger(i) || i < 0 || i >= count || out.some(x => x.i === i) || out.length >= 10) return
    out.push({ i, terms: Array.isArray(terms) ? terms.map(t => String(t).toLowerCase().slice(0, 40)).slice(0, 8) : [] })
  }
  try {
    const m = /\{[\s\S]*\}/.exec(text)
    const parsed = m ? (JSON.parse(m[0]) as { files?: Array<{ n?: unknown; terms?: unknown }> }) : undefined
    for (const f of parsed?.files ?? []) add(f?.n, f?.terms)
  } catch {}
  if (out.length === 0) for (const m of text.matchAll(/\b(\d{1,3})\b/g)) add(m[1], [])
  return out
}

// One line per file, as the coach is shown it.
export function indexText(files: KbFile[], limit = 45000): string {
  const lines: string[] = []
  let used = 0
  for (let i = 0; i < files.length; i++) {
    const f = files[i]
    if (!f) continue
    const line = `${i + 1}. ${f.p} [${f.k}, ${kchars(f.n)} chars]${f.h.length ? ` ${f.h.join(' | ')}` : ''}`.slice(0, 300)
    if (used + line.length > limit) {
      lines.push(`(${files.length - i} more files not listed)`)
      break
    }
    lines.push(line)
    used += line.length + 1
  }
  return lines.join('\n')
}

// A bigger rule book needs a stronger reader. Opus and Fable are never suggested: they cost
// several times more, and that choice is the person's.
export function suggestModel(files: number, chars: number): { model: string; why: string } {
  if (files === 0) return { model: 'haiku', why: 'no knowledge files: a rewrite needs no more' }
  if (chars < 100_000 && files < 40) return { model: 'haiku', why: `${files} files, ${kchars(chars)} chars: small enough for the fastest model` }
  return { model: 'sonnet', why: `${files} files, ${kchars(chars)} chars: picking the right rules among this many needs a stronger model` }
}

const PICK = `You choose which knowledge files a prompt engineer needs before rewriting a user's request for a coding agent.
You get the request and a numbered index of the project's files: path, kind, size, then headings (md), the skill's description, or column names (csv).
Choose the files whose rules, decisions or data bear on the request: at most 8, fewer when fewer apply, none when none applies.
For each, give 3 to 6 short lowercase search terms (single words, as they would appear in the file) that locate the relevant sections or rows.
Answer with JSON only, no other text: {"files":[{"n":3,"terms":["billing","refund"]}]}`

async function kbHome($: Api): Promise<string> {
  try {
    return String((await $.env.get('HOME')) ?? '')
  } catch {
    return ''
  }
}

// Lists a project's .md and .csv files and its skills, with a line of headings for each.
async function scanProject($: Api, root: string): Promise<KbIndex> {
  const found: Array<{ abs: string; p: string; k: KbFile['k']; n: number }> = []
  let isCut = false
  const queue: Array<{ dir: string; rel: string; depth: number }> = [{ dir: root, rel: '', depth: 0 }]
  let listed = 0
  while (queue.length && !isCut) {
    const at = queue.shift()!
    if (++listed > 2500) {
      isCut = true
      break
    }
    let entries: Awaited<ReturnType<Api['fs']['list']>> = []
    try {
      entries = await $.fs.list(at.dir)
    } catch {
      continue
    }
    for (const f of entries) {
      const rel = at.rel ? `${at.rel}/${f.name}` : f.name
      if (f.kind === 'dir') {
        const hidden = (f.name.startsWith('.') && f.name !== '.claude') || looksSecret(f.name)
        if (!hidden && !KB_SKIP_DIRS.has(f.name.toLowerCase()) && at.depth < KB_MAX_DEPTH) {
          queue.push({ dir: `${at.dir}/${f.name}`, rel, depth: at.depth + 1 })
        }
      } else if (f.kind === 'file' && f.size > 0) {
        const k = /\.csv$/i.test(f.name) ? 'csv' : /\.md$/i.test(f.name) ? 'md' : undefined
        if (!k || looksSecret(f.name)) continue
        if (found.length >= KB_MAX_FILES) {
          isCut = true
          break
        }
        found.push({ abs: `${at.dir}/${f.name}`, p: rel, k, n: f.size })
      }
    }
  }
  // The person's own rules and skills, which apply to every project. Listed by full path.
  const home = await kbHome($)
  if (home) {
    try {
      const st = await $.fs.stat(`${home}/.claude/CLAUDE.md`)
      if (st.kind === 'file') found.unshift({ abs: `${home}/.claude/CLAUDE.md`, p: '~/.claude/CLAUDE.md', k: 'md', n: st.size })
    } catch {}
    try {
      for (const s of await $.fs.list(`${home}/.claude/skills`)) {
        if (s.kind === 'file' || found.length >= KB_MAX_FILES + 80) continue
        try {
          const st = await $.fs.stat(`${home}/.claude/skills/${s.name}/SKILL.md`)
          if (st.kind === 'file') found.push({ abs: `${home}/.claude/skills/${s.name}/SKILL.md`, p: `~/.claude/skills/${s.name}/SKILL.md`, k: 'md', n: st.size })
        } catch {}
      }
    } catch {}
  }
  const files: KbFile[] = []
  for (let i = 0; i < found.length; i += 16) {
    const batch = found.slice(i, i + 16)
    const heads = await Promise.all(
      batch.map(async f => {
        try {
          return String(await $.fs.read(f.abs, { offset: 0, length: KB_HEAD_BYTES }))
        } catch {
          return ''
        }
      }),
    )
    batch.forEach((f, j) => files.push({ p: f.p, k: f.k, n: f.n, h: headingsOf(f.k, f.p, heads[j] ?? '') }))
  }
  return { root, at: await $.clock.now(), files, isCut }
}

const absOf = (root: string, home: string, p: string) => (p.startsWith('~/') ? `${home}/${p.slice(2)}` : `${root}/${p}`)

async function kbRoot($: Api, s: Settings): Promise<string> {
  if (!s.kbOn) return ''
  if (s.kbProject !== 'auto') return s.kbProject
  try {
    return String(await $.session.cwd())
  } catch {
    return ''
  }
}

async function loadIndex($: Api, root: string, isFresh = false): Promise<KbIndex | undefined> {
  if (!root) return undefined
  if (!isFresh) {
    try {
      const saved = (await $.store.get(storeKey('kb', root))) as KbIndex | undefined
      if (saved && typeof saved === 'object' && Array.isArray(saved.files) && saved.root === root) {
        const now = await $.clock.now().catch(() => 0)
        if (!now || now - saved.at < KB_STALE_MS) return saved
      }
    } catch {}
  }
  const idx = await scanProject($, root)
  try {
    await $.store.set(storeKey('kb', root), idx)
  } catch {}
  return idx
}

async function loadPrefs($: Api, root: string): Promise<{ pins: string[]; skips: string[] }> {
  try {
    const p = (await $.store.get(storeKey('kbprefs', root))) as { pins?: unknown; skips?: unknown } | undefined
    const list = (x: unknown) => (Array.isArray(x) ? x.map(String) : [])
    return { pins: list(p?.pins), skips: list(p?.skips) }
  } catch {
    return { pins: [], skips: [] }
  }
}

// Brings the panel's knowledge lines up to date with the chosen project. isScan: scan it now.
async function refreshKb($: Api, isScan = false) {
  try {
    const s = (await read($, settings)) as Settings
    const root = await kbRoot($, s)
    if (!root) {
      await update($, kbState, (x): KbState => ({ ...x, info: null, read: [], pins: [], skips: [], busy: '' }))
      return
    }
    let idx: KbIndex | undefined
    if (isScan) {
      await update($, kbState, (x): KbState => ({ ...x, busy: 'Scanning files…' }))
      idx = await loadIndex($, root, true)
    } else {
      try {
        const saved = (await $.store.get(storeKey('kb', root))) as KbIndex | undefined
        if (saved && Array.isArray(saved.files) && saved.root === root) idx = saved
      } catch {}
    }
    const prefs = await loadPrefs($, root)
    await update($, kbState, (x): KbState => ({
      ...x,
      busy: '',
      pins: prefs.pins,
      skips: prefs.skips,
      read: x.info?.root === root ? x.read : [],
      info: {
        root,
        name: baseName(root),
        files: idx ? idx.files.length : -1,
        chars: idx ? idx.files.reduce((n, f) => n + f.n, 0) : 0,
        at: idx ? idx.at : 0,
        isCut: idx?.isCut === true,
      },
    }))
  } catch {
    try {
      await update($, kbState, (x): KbState => ({ ...x, busy: '' }))
    } catch {}
  }
}

async function setPref($: Api, p: string, kind: 'pin' | 'skip' | 'clear') {
  const k = await read($, kbState)
  const root = k.info?.root
  if (!root) return
  const pins = k.pins.filter(x => x !== p)
  const skips = k.skips.filter(x => x !== p)
  if (kind === 'pin' && !k.pins.includes(p)) pins.push(p)
  if (kind === 'skip' && !k.skips.includes(p)) skips.push(p)
  await $.store.set(storeKey('kbprefs', root), { pins, skips })
  await update($, kbState, (x): KbState => ({ ...x, pins, skips }))
}

// Paths a rules file names: in backticks (spaces allowed) or bare. ~ is the home folder.
export function pathsIn(text: string, home: string): string[] {
  const out = new Set<string>()
  const add = (raw: string) => {
    let p = raw.trim().replace(/[.,;:)\]]+$/, '').replace(/\/+$/, '')
    if (p.startsWith('~/')) p = `${home}/${p.slice(2)}`
    if (!p.startsWith('/') || p.split('/').length < 4 || p.length > 300) return
    if (p === home || p.startsWith(`${home}/.claude`) || /[*<>|]/.test(p) || looksSecret(p)) return
    out.add(p)
  }
  for (const m of text.matchAll(/`((?:~\/|\/)[^`\n]+)`/g)) add(m[1] ?? '')
  for (const m of text.matchAll(/(?:^|[\s(])((?:~\/|\/)[\w.\-\/]+)/gm)) add(m[1] ?? '')
  return [...out].slice(0, 60)
}

// The project a named path belongs to: the nearest folder at or above it that has a CLAUDE.md;
// with none, the folder itself (or the folder a named file is in).
async function projectOf($: Api, path: string, home: string): Promise<string | undefined> {
  let at = path
  for (let i = 0; i < 5; i++) {
    if (!at || at === '/' || at === home || at.split('/').length < 3) break
    try {
      if (await $.fs.exists(`${at}/CLAUDE.md`)) return at
    } catch {}
    at = at.slice(0, at.lastIndexOf('/'))
  }
  if (await isFolder($, path)) return path
  const parent = path.slice(0, path.lastIndexOf('/'))
  if (/\.[A-Za-z0-9]{1,5}$/.test(path) && parent !== home && parent.split('/').length >= 4 && (await isFolder($, parent))) return parent
  return undefined
}

// A folder is a project when it carries a rules file. Not every project names it CLAUDE.md,
// and folders on an external drive often do not.
const RULE_FILES = ['CLAUDE.md', 'AGENTS.md', '.claude/CLAUDE.md', 'START_HERE.md', 'RULES.md']
async function hasRules($: Api, dir: string): Promise<boolean> {
  for (const f of RULE_FILES) {
    try {
      if (await $.fs.exists(`${dir}/${f}`)) return true
    } catch {}
  }
  return false
}

async function isFolder($: Api, path: string): Promise<boolean> {
  try {
    return (await $.fs.stat(path)).kind === 'dir'
  } catch {}
  try {
    await $.fs.list(path)
    return true
  } catch {
    return false
  }
}

// Projects are found two ways, both on this machine only: folders the person has used Claude
// Code in that carry a rules file (Claude's own list), and folders their main ~/.claude/CLAUDE.md
// points to. Folders added by hand are kept.
async function findProjects($: Api) {
  await update($, kbState, (x): KbState => ({ ...x, note: 'Looking for projects…' }))
  const found: KbProject[] = []
  try {
    const home = await kbHome($)
    const raw = String(await $.fs.read(`${home}/.claude.json`))
    const paths = Object.keys((JSON.parse(raw) as { projects?: Record<string, unknown> }).projects ?? {})
    for (const p of paths) {
      if (found.length >= 40) break
      if (p === home || p === '/' || /\/(worktrees|scratch-workspaces)\//.test(p) || /\/\.claude(\/|$)/.test(p) || looksSecret(p)) continue
      try {
        if (await hasRules($, p)) found.push({ path: p, name: baseName(p) })
      } catch {}
    }
  } catch {}
  try {
    const home = await kbHome($)
    const main = String(await $.fs.read(`${home}/.claude/CLAUDE.md`))
    for (const p of pathsIn(main, home)) {
      if (found.length >= 40) break
      const root = await projectOf($, p, home)
      if (root && !found.some(f => f.path === root)) found.push({ path: root, name: baseName(root) })
    }
  } catch {}
  await saveProjects($, found, true)
}

async function saveProjects($: Api, add: KbProject[], isFound = false) {
  const next = await update($, kbState, (x): KbState => {
    const byPath = new Map(x.projects.map(p => [p.path, p]))
    for (const p of add) if (!byPath.has(p.path)) byPath.set(p.path, p)
    const projects = [...byPath.values()].sort((a, b) => a.name.localeCompare(b.name)).slice(0, 60)
    return { ...x, projects, note: isFound ? `Found ${add.length} project${add.length === 1 ? '' : 's'}: choose one in the Project list above.` : '' }
  })
  try {
    await $.store.set('kbProjects', next.projects)
  } catch {}
}

async function addProject($: Api, typed: string) {
  let path = typed.trim().replace(/^["'`]|["'`]$/g, '').replace(/\/+$/, '')
  if (!path) {
    await update($, kbState, (x): KbState => ({ ...x, note: "Type the folder's full path in the box first, for example ~/Documents/my-project." }))
    return
  }
  if (path === '~') path = await kbHome($)
  if (path.startsWith('~/')) path = `${await kbHome($)}/${path.slice(2)}`
  if (looksSecret(path)) {
    await update($, kbState, (x): KbState => ({ ...x, note: 'Not added: that folder looks like it holds passwords or keys, which are never read.' }))
    return
  }
  if (!path.startsWith('/') || !(await isFolder($, path))) {
    await update($, kbState, (x): KbState => ({ ...x, note: `Not added: "${path.slice(0, 80)}" is not a folder this computer can open. Use its full path.` }))
    return
  }
  addText = ''
  await saveProjects($, [{ path, name: baseName(path) }])
  await saveSettings($, { kbProject: path, kbOn: true })
  await update($, kbState, (x): KbState => ({ ...x, note: `Added ${baseName(path)} and chose it.` }))
  await refreshKb($, true)
}

// What the coach gets for one prompt. Never throws; '' when knowledge is off or nothing applies.
async function knowledge($: Api, query: string): Promise<string> {
  try {
    const s = (await read($, settings)) as Settings
    const root = await kbRoot($, s)
    if (!root) return ''
    const idx = await loadIndex($, root)
    if (!idx || idx.files.length === 0) {
      await refreshKb($)
      return ''
    }
    const prefs = await loadPrefs($, root)
    const files = idx.files.filter(f => !prefs.skips.includes(f.p))
    const total = files.reduce((n, f) => n + f.n, 0)
    const own = termsFrom(query)
    let picks: Array<{ f: KbFile; terms: string[] }> = []
    let note = ''
    if (total <= KB_ALL_UNDER) {
      picks = files.map(f => ({ f, terms: own }))
    } else {
      const r = await $.model
        .complete({
          model: MODELS[s.model]?.id ?? s.model,
          system: PICK,
          prompt: `REQUEST:\n${query.slice(0, 6000)}\n\nINDEX:\n${indexText(files)}`,
          effort: 'low',
          maxTokens: 700,
          timeoutMs: 90000,
        })
        .catch(() => undefined)
      const chosen = r && r.isAnswered ? parsePick(r.text, files.length) : []
      if (!r || !r.isAnswered) note = 'The picking step failed: only pinned files and CLAUDE.md files were read.'
      for (const c of chosen) {
        const f = files[c.i]
        if (f) picks.push({ f, terms: [...new Set([...c.terms, ...own])] })
      }
      // Pinned files always go; if the pick failed, the rule files at the top still do.
      const always = files.filter(f => prefs.pins.includes(f.p) || (chosen.length === 0 && /(^|\/)CLAUDE\.md$/.test(f.p)))
      for (const f of always.reverse()) if (!picks.some(p => p.f.p === f.p)) picks.unshift({ f, terms: own })
    }
    const home = await kbHome($)
    const parts: string[] = []
    const readList: KbRead[] = []
    let left = KB_SEND_BUDGET
    for (const { f, terms } of picks) {
      if (left < 400) break
      try {
        const text = String(await $.fs.read(absOf(root, home, f.p), { offset: 0, length: 4 * 1024 * 1024 - 1 }))
        const cut = excerpt(f.k, text, terms, Math.min(KB_FILE_BUDGET, left))
        if (!cut.trim()) continue
        left -= cut.length
        parts.push(`--- ${f.p} ---\n${cut}`)
        readList.push({ p: f.p, used: cut.length, of: text.length })
      } catch {}
    }
    const prefsNow = prefs
    await update($, kbState, (x): KbState => ({
      ...x,
      read: readList,
      pins: prefsNow.pins,
      skips: prefsNow.skips,
      busy: note,
      info: { root, name: baseName(root), files: idx.files.length, chars: idx.files.reduce((n, f) => n + f.n, 0), at: idx.at, isCut: idx.isCut },
    }))
    return parts.join('\n\n')
  } catch {
    return ''
  }
}


// Sends exactly `text` as the person's own message. It becomes the goal the
// coach checks the next answers against.
async function send($: Api, text: string, isNewGoal: boolean) {
  if (!text.trim()) return
  editing = undefined
  try {
    const s = (await read($, settings)) as Settings
    if (s.parallel && !text.includes(PARALLEL)) text = `${text}\n\n${PARALLEL}`
    if (s.listRequests && !text.includes(LIST_REQUESTS)) text = `${text}\n\n${LIST_REQUESTS}`
    text = withModeLines(s, text)
  } catch {}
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
    gen: (x.gen ?? 0) + 1,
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
    const text = await ask($, `${NEXT}\n\nORIGINAL GOAL:\n${goal}\n\nEXECUTOR'S FINAL ANSWER:\n${d.lastAnswer.slice(-20000)}`, COACH, `${goal}\n${d.lastAnswer.slice(-3000)}`)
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
// canBeEmpty: with nothing typed, the coach drafts the reply to the agent's last message.
async function improveOnly($: Api, text: string, isLight = false, canBeEmpty = false) {
  if (running || (!text.trim() && !canBeEmpty)) return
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

// ── Agents at work ──
// Subagents and teammates come from the engine's own list. A workflow's agents are not in that
// list, so they are counted from their start (agent.spawn carries the run's id) to the end of
// their turn. An entry that never reports an end is dropped after 45 minutes.
const EMPTY_AGENTS: AgentsLive = { rows: [], workflows: 0 }
const agentsLive = atom({ plugin: 'senior-prompt-engineer', key: 'agents' } as const, EMPTY_AGENTS, { shape: 'agents-1' })
const wfAgents = new Map<string, { row: AgentRow; runId: string; since: number }>()

async function refreshAgents($: Api) {
  try {
    const rows: AgentRow[] = []
    try {
      for (const a of await $.agent.list()) {
        if (a.taskStatus !== 'running' && a.taskStatus !== 'pending') continue
        rows.push({ id: a.id, name: String(a.name ?? a.description ?? a.type ?? 'agent').slice(0, 70), type: String(a.type ?? 'agent'), isWorkflow: false })
      }
    } catch {}
    const now = await $.clock.now().catch(() => 0)
    const runs = new Set<string>()
    for (const [id, w] of wfAgents) {
      if (now && now - w.since > 45 * MIN) {
        wfAgents.delete(id)
        continue
      }
      runs.add(w.runId)
      if (!rows.some(r => r.id === id)) rows.push(w.row)
    }
    const next: AgentsLive = { rows: rows.slice(0, 40), workflows: runs.size }
    const prev = await read($, agentsLive)
    if (JSON.stringify(prev) !== JSON.stringify(next)) await update($, agentsLive, (): AgentsLive => next)
  } catch {}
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

// "Ask Claude to list my requests": one line added to what the person sends, so every answer
// ends with a firm status of everything asked in the session.
// One line, visible in the message: split independent work, and give each worker its own files.
const PARALLEL = '(Where parts of this are independent, do them in parallel: subagents, more than one workflow, or separate sessions, whichever fits. Give each one its own files and resources so no two touch the same thing, and do anything shared one at a time. Before starting, say who owns what. If the work is small or its parts depend on each other, do it in one go and say so.)'
// "Project Audit & Security Review": a read-only pass. The line asks for it; the tool.call guard
// below enforces it (file-writing tools and changing shell commands are refused while it is on).
export const AUDIT = '(Audit mode is on: read-only. Inspect this project for security vulnerabilities, bugs, architectural weaknesses, wasted money (unneeded API calls, redundant or costly operations), broken or unused references, missing dependencies, duplicated logic, and whether its CSV, Markdown, config files, skills and docs match the real implementation. Do not create, edit, move, rename or delete any file. Report each finding as: 1. issue, 2. severity, 3. file or component, 4. impact, 5. recommended fix, 6. estimated cost or performance effect when it applies.)'
// "Automode": keep going to a verified finish; the safety limits stay as they are.
export const AUTO = '(Automode is on: work on your own until this is genuinely complete. Decide the next step from my request and the project\'s docs, CSV files, instructions and skills; do not stop to ask about minor choices, follow the documented conventions. Implement, test, debug and re-run until it passes. Keep a running list of done, pending, blocked and open decisions. Never bypass security, authentication or permissions, never expose secrets, and do nothing irreversible, financial or production-affecting without the required approval: pause only that step, note the blocker, and continue with independent work. End with one final report of what was done, how it was verified, and what is left.)'
// ── Autopilot: with Automode or Audit mode on, the mod itself answers each finished turn ──
// The person types the goal once. Each time Claude ends a turn, the coach reads the goal and
// Claude's last answer and sends the next message on the person's behalf: answering Claude's
// questions, deciding, pushing on what is unfinished, or proposing the next idea. It stops on
// "ALL DONE", when the person types or interrupts, when the session is marked done, or at the cap.
export const AUTO_MAX_ROUNDS = 25
const AUTO_TAG = '[Sent automatically by Senior Prompt Engineer'
export const AUTOPILOT = `You are driving this coding session on the user's behalf while they are away. The executor just finished a round. Read the user's ORIGINAL GOAL and the executor's LAST ANSWER, and write the single next message to the executor, as the user would.
- If the executor asked questions or offered options: answer and decide them yourself (see BEYOND REWRITING).
- If anything from the goal is unfinished, unverified or blocked by something the executor can resolve: tell it exactly what to do next.
- If the goal is done and verified but something clearly useful and in scope is left (a test, a check, a gap, an improvement directly serving the goal): propose it as the next instruction. Do not widen the scope for its own sake.
- If what remains is only the user's (money, credentials, deleting data, production releases, irreversible steps, personal preferences): tell the executor to prepare everything else, list those under "Needs your call:", and stop. Then output ALL DONE on the next round.
- If everything is truly done and verified and nothing useful is left: output exactly ALL DONE
- Output exactly NO FOLLOW-UP when a message from you would not move the work: the executor is waiting for agents, lanes, workflows or other sessions that will report back on their own; it has closed, handed off or opened a new session to continue; it is waiting on the user's own call; or your message would repeat or contradict one of YOUR RECENT MESSAGES. Never tell it to "continue in this session" after it handed off, and never alternate between "wait" and "don't wait".
Output ONLY the message text (or ALL DONE, or NO FOLLOW-UP). Keep it short and concrete.`
export const AUTOPILOT_AUDIT = `MODE: AUDIT (read-only). The executor must not change any file. Your next message steers the audit: name the parts of the project not yet inspected (security, bugs, architecture, wasted API calls or money, CSV/Markdown/config/skills consistency with the code, broken or unused references, missing dependencies, duplicated logic), and ask for findings in the format: issue, severity, file or component, impact, recommended fix, cost or performance effect. When every area is covered and a consolidated prioritized report has been given, output ALL DONE.`
let autoBusy = false
let autoFails = 0
// Kept in session state, not module variables, so a reload of the mod cannot reset the count.
const EMPTY_AUTO: AutoState = { rounds: 0, handoff: false, mark: '', recent: [] }
const autoState = atom({ plugin: 'senior-prompt-engineer', key: 'auto' } as const, EMPTY_AUTO, { shape: 'auto-1' })
const AUTO_HANDOFF_TOOLS = ['mcp__ccd_session__start_session', 'mcp__ccd_session__hand_off_to_session', 'mcp__ccd_turn__wrap_up']
const WAITING = /\b(wait(ing)? (for|on|until) (the |all |each |its |their |\w+ )?(lanes?|agents?|sub-?agents?|sessions?|workflows?|builders?|teammates?|reports?)|(lanes?|agents?|sessions?|workflows?|builders?) (are |is )?(still )?(running|working)|resume prompt|handoff prompt|handed (it )?off|closed? (this|the) session|session (is )?(closed|done))\b/i
// Automode's own rule for whether to follow up at all, checked before any model call.
// Returns why it holds back, or undefined when a follow-up may be useful.
export function autoHold(x: { mark: string; handoff: boolean; agentsRunning: number; contextPct: number; answer: string }): string | undefined {
  if (x.mark === '\u2705') return 'the session is marked done'
  if (x.mark === '\u23f3') return 'the session is paused or handed off'
  if (x.mark === '\u26a0\ufe0f' || x.mark === '\u26a0') return 'the session is marked blocked'
  if (x.handoff) return 'this session handed off or wrapped up; the new session continues the work'
  if (x.contextPct >= 50) return 'context is past 50%; the session should close, not take more work'
  if (x.agentsRunning > 0) return 'agents are still working; their reports wake Claude, no nudge needed'
  if (WAITING.test(x.answer.slice(-1500))) return 'Claude is waiting on other work or closing; nothing to answer'
  return undefined
}
const normAuto = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 300)
export function autoShouldRun(x: { autoMode: boolean; auditMode: boolean; isMain: boolean; reason: string; answer: string; done: boolean; rounds: number; busy: boolean }): boolean {
  return (x.autoMode || x.auditMode) && x.isMain && x.reason === 'answer' && !!x.answer.trim() && !x.done && x.rounds < AUTO_MAX_ROUNDS && !x.busy
}
async function autopilot($: Api, answer: string) {
  autoBusy = true
  try {
    const s = (await read($, settings)) as Settings
    const d = await read($, draft)
    const st = await read($, autoState)
    let pct = 0
    try {
      pct = (await $.session.usage()).context?.percent ?? 0
    } catch {}
    const live = await read($, agentsLive)
    const hold = autoHold({ mark: st.mark, handoff: st.handoff, agentsRunning: live.rows.length + live.workflows, contextPct: pct, answer })
    if (hold) {
      await update($, draft, (x): Draft => ({ ...x, message: `Autopilot is holding: ${hold}.` }))
      return
    }
    let autoRounds = st.rounds
    const goal = d.goal || '(no goal recorded: infer it from the answer)'
    const mode = s.auditMode ? `\n\n${AUTOPILOT_AUDIT}` : ''
    $.ui.status(`Autopilot: thinking (round ${autoRounds + 1}/${AUTO_MAX_ROUNDS})…`)
    const recent = st.recent.length ? `\n\nYOUR RECENT MESSAGES (oldest first):\n${st.recent.map((r, i) => `${i + 1}. ${r}`).join('\n')}` : ''
    const text = await ask($, `${AUTOPILOT}${mode}${recent}\n\nORIGINAL GOAL:\n${goal}\n\nEXECUTOR'S LAST ANSWER:\n${answer.slice(-20000)}`, COACH, `${goal}\n${answer.slice(-3000)}`, ADVISOR)
    $.ui.status(undefined)
    if (!text) {
      autoFails++
      await update($, draft, (x): Draft => ({ ...x, message: `Autopilot could not draft the next step (${lastError}).${autoFails >= 2 ? ' Stopped.' : ''}` }))
      if (autoFails >= 2) $.ui.toast('Autopilot stopped: the coach failed twice. Type a message to restart it.')
      return
    }
    autoFails = 0
    // The person typed while the coach was thinking: their message wins.
    if (await read($, turnActive)) return
    // The stop words count even when the coach adds lines after them (such as "Needs your call:").
    if (/^\s*ALL DONE\b/.test(text)) {
      const rest = text.replace(/^\s*ALL DONE\b[\s.:-]*/, '').trim()
      await update($, draft, (x): Draft => ({ ...x, message: `Autopilot: all done after ${autoRounds} round(s) ✅${rest ? `\n${rest}` : ''}` }))
      $.ui.toast('Autopilot: the goal looks done. Review the work when you are back.')
      await update($, autoState, x => ({ ...x, rounds: AUTO_MAX_ROUNDS }))
      return
    }
    // The coach's own judgement, or a message it already sent: no follow-up this time.
    if (/^\s*NO FOLLOW-?UP\b/i.test(text) || st.recent.some(r => normAuto(r) === normAuto(text))) {
      await update($, draft, (x): Draft => ({ ...x, message: 'Autopilot: no follow-up needed right now.' }))
      return
    }
    autoRounds++
    await update($, autoState, x => ({ ...x, rounds: autoRounds, recent: [...x.recent, text.slice(0, 600)].slice(-3) }))
    await update($, draft, (x): Draft => ({ ...x, message: `Autopilot round ${autoRounds}/${AUTO_MAX_ROUNDS} sent.` }))
    const label = s.auditMode ? (s.autoMode ? 'Audit + Automode' : 'Audit mode') : 'Automode'
    await $.prompt.submit({ text: `${AUTO_TAG} (${label}), round ${autoRounds}/${AUTO_MAX_ROUNDS}, not typed by the user]\n${withModeLines(s, text)}` })
    if (autoRounds >= AUTO_MAX_ROUNDS) $.ui.toast(`Autopilot reached ${AUTO_MAX_ROUNDS} rounds and will stop after this one.`)
  } catch {
    $.ui.status(undefined)
  } finally {
    autoBusy = false
  }
}

export function withModeLines(s: Pick<Settings, 'auditMode' | 'autoMode'>, text: string): string {
  if (s.auditMode && !text.includes(AUDIT)) text = `${text}\n\n${AUDIT}`
  if (s.autoMode && !text.includes(AUTO)) text = `${text}\n\n${AUTO}`
  return text
}
// Shell commands that change files, history or packages. Audit mode refuses them; reading,
// listing, grepping, git status/log/diff and test runs pass.
const MUTATING_SHELL = /(^|[;&|(`]\s*|\$\(\s*)(sudo\s+)?(rm|rmdir|mv|cp|touch|mkdir|ln|chmod|chown|truncate|dd|tee|install|unlink|shred|patch)\b|\bsed\s+(-[a-zA-Z]*i|--in-place)|\bperl\s+-[a-zA-Z]*i|(^|[^0-9&<>])>>?\s*(?!&|\/dev\/null)[^\s|&;]|\bgit\s+(add|commit|push|reset|checkout|switch|restore|rm|mv|clean|stash|rebase|merge|cherry-pick|revert|apply|tag|branch\s+-[dDmM])\b|\b(npm|pnpm|yarn|bun)\s+(i|install|add|remove|uninstall|update|upgrade|publish|link)\b|\bpip3?\s+(install|uninstall)\b|\bbrew\s+(install|uninstall|upgrade)\b|\bwrangler\s+(deploy|publish|delete|secret\s+put)\b|\bvercel\s+(deploy|--prod|rm)\b|\bpython3?\s+-c\b.*\b(open\s*\(.*['"][wa]|remove|unlink|rename|rmtree)/
export function auditBlocks(tool: string, input: unknown): string | undefined {
  const t = tool
  if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(t)) return `${t} changes files`
  if (/^mcp__claude-artifacts__(publish|edit_version|delete)/.test(t)) return `${t} publishes or changes content`
  if (t === 'Bash') {
    const cmd = String((input as { command?: unknown } | undefined)?.command ?? '')
    if (MUTATING_SHELL.test(cmd)) return 'that shell command can change files'
  }
  return undefined
}
const LIST_REQUESTS = '(After your answer, list every request I have made in this session with its status: done, in progress, pending or blocked. Use a list or a table, whichever reads better.)'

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
      const projects = await $.store.get('kbProjects')
      if (Array.isArray(projects)) {
        const clean = (projects as KbProject[]).filter(p => p && typeof p.path === 'string' && typeof p.name === 'string')
        await update($, kbState, (x): KbState => ({ ...x, projects: clean }))
      }
      await refreshKb($)
    } catch {}
    try {
      // Agents come and go between this session's own events: look again every 15 seconds.
      $.clock.every(15_000, () => void refreshAgents($))
    } catch {}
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

  // Audit mode is read-only for real: the guard refuses file-changing tools for the main
  // session and its subagents alike. Off, it passes everything untouched.
  on('tool.call', async ($, e, next) => {
    let why: string | undefined
    try {
      const s = (await read($, settings)) as Settings
      // Tool input fields sit flat on the event (e.command for Bash).
      const ev = e as unknown as { tool: string; input?: unknown }
      if (s.auditMode) why = auditBlocks(ev.tool, ev.input ?? ev)
    } catch {}
    if (why) {
      try {
        const now = new Date(await $.clock.now()).toISOString()
        const log = ((await $.store.get('auditLog')) as string[] | undefined) ?? []
        await $.store.set('auditLog', [...log, `${now} refused ${String((e as unknown as { tool: string }).tool)}: ${why}`].slice(-200))
      } catch {}
      return { deny: `Senior Prompt Engineer: Audit mode is on (read-only), so this was refused: ${why}. Report the change as a recommendation instead. The person can turn Audit mode off in the panel's Settings > Checkboxes.` }
    }
    const r = await next(e)
    try {
      const ev = e as unknown as { tool: string; agentId?: string }
      if (!ev.agentId && AUTO_HANDOFF_TOOLS.includes(ev.tool) && !(r as { deny?: string }).deny) {
        await update($, autoState, x => ({ ...x, handoff: true }))
      }
    } catch {}
    return r
  }).catch(($, e, next) => next(e))

  // A title starting with the done mark means the session is done; any other title means it is not.
  on('tool.call', { tool: 'mcp__ccd_session_mgmt__set_session_title' }, async ($, e, next) => {
    const r = await next(e)
    try {
      // Tool input fields sit flat on the event; older engines nested them under input.
      const ev = e as unknown as { title?: unknown; input?: { title?: unknown } }
      const title = String(ev.title ?? ev.input?.title ?? '')
      await update($, selfCheck, x => ({ ...x, done: /^\s*\u2705/.test(title) }))
      const mark = (/^\s*(\u2705|\u23f3|\u26a0\ufe0f?|\ud83d\udd04)/.exec(title) ?? [])[1] ?? ''
      await update($, autoState, x => ({ ...x, mark }))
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
      // The person's own typed messages only; what the panel sends gets the line in send().
      if (s.parallel && typed && !e.isMeta && !e.command && text.trim() && !looksAutomated(e.text) && !text.includes(PARALLEL)) {
        text = `${text}\n\n${PARALLEL}`
      }
      if (s.listRequests && typed && !e.isMeta && !e.command && text.trim() && !looksAutomated(e.text) && !text.includes(LIST_REQUESTS)) {
        text = `${text}\n\n${LIST_REQUESTS}`
      }
      if (typed && !e.isMeta && !e.command && text.trim() && !looksAutomated(e.text)) {
        text = withModeLines(s, text)
        // A person's message is the goal autopilot works toward, and restarts its count.
        await update($, autoState, () => EMPTY_AUTO)
        autoFails = 0
        if (s.autoMode || s.auditMode) await update($, draft, (x): Draft => ({ ...x, goal: e.text }))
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
    void refreshAgents($)
    return next(e)
  })

  // A workflow's agent starts: counted until its turn ends.
  on('agent.spawn', async ($, e, next) => {
    const r = await next(e)
    try {
      if (e.workflow && r.agentId) {
        const since = await $.clock.now().catch(() => 0)
        const name = String(e.description || `workflow agent ${e.workflow.agentIndex}`).slice(0, 70)
        wfAgents.set(r.agentId, { row: { id: r.agentId, name, type: String(e.subagentType || 'workflow'), isWorkflow: true }, runId: e.workflow.runId || 'run', since })
      }
      void refreshAgents($)
    } catch {}
    return r
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    const out = await next(e)
    if (e.agentId) wfAgents.delete(e.agentId)
    void refreshAgents($)
    if (!e.agentId) await update($, turnActive, () => false)
    if (!e.agentId && e.reason === 'answer' && e.answer.trim()) {
      await update($, draft, (x): Draft => ({ ...x, lastAnswer: e.answer.slice(-20000) }))
    }
    try {
      const s = (await read($, settings)) as Settings
      const sc = await read($, selfCheck)
      const answer = e.reason === 'answer' ? e.answer : ''
      const st = await read($, autoState)
      if (autoShouldRun({ autoMode: s.autoMode, auditMode: s.auditMode, isMain: !e.agentId, reason: e.reason, answer, done: sc.done, rounds: st.rounds, busy: autoBusy || autoFails >= 2 })) {
        void autopilot($, answer)
      }
    } catch {}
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
    const k = await read($, kbState)
    const live = await read($, agentsLive)
    const set = (patch: Partial<Settings>) => () => saveSettings($, patch)
    const current = () => editing ?? d.improved
    // A new key after each send: a field keeps what was typed in it until it is drawn as another.
    const boxKey = `improved${d.gen ? `-${d.gen}` : ''}`
    const busy = d.status === 'thinking'
    const hasDraft = d.status === 'ready' || d.status === 'error'
    const model = MODELS[s.model] ?? { id: s.model, label: s.model, note: '' }
    const effort = s.effort ?? 'medium'
    const insights = await insightsLine($, Box, Text)
    const working = await read($, turnActive)
    const suggested = k.info && k.info.files >= 0 ? suggestModel(k.info.files, k.info.chars) : undefined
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
    // The two mode switches: a checkbox, its description, and a toast saying what changed.
    const modeCheck = (key: string, isOn: boolean, text: string, help: string, field: 'auditMode' | 'autoMode') => (
      <Box key={key} flexDirection="column">
        <Button key={`${key}-btn`} variant="secondary" onPress={() => {
          void saveSettings($, { [field]: !isOn } as Partial<Settings>).then(async () => {
            $.ui.toast(`${text.replace(/^Enable /, '')}: ${isOn ? 'off' : field === 'auditMode' ? 'on (read-only, runs on its own)' : 'on (runs on its own until done)'}`)
            // Turned on while Claude is idle with an answer on screen: start driving now.
            await update($, autoState, x => ({ ...x, rounds: 0, recent: [] }))
            autoFails = 0
            const d = await read($, draft)
            if (!isOn && d.lastAnswer && !(await read($, turnActive)) && !autoBusy) void autopilot($, d.lastAnswer)
          })
        }}>
          <Text bold color={isOn ? 'claude' : 'subtle'}>{isOn ? '■' : '□'}</Text>
          <Text> {text}</Text>
        </Button>
      </Box>
    )
    // A Settings section's header: closed until pressed, and it stays as the person left it.
    const section = (key: string, title: string, isOpen: boolean, patch: Partial<Settings>) => (
      <Button key={key} variant="secondary" onPress={() => void saveSettings($, patch)}>
        <Text bold>{isOpen ? '▾' : '▸'}</Text>
        <Text> {title}</Text>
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
            {stat('PLAYBOOK', s.usePlaybook ? 'on' : 'off')}
            {stat('AGENTS', `${live.rows.length} active · ${live.workflows} workflow${live.workflows === 1 ? '' : 's'}`)}
            {stat('KNOWLEDGE', !s.kbOn ? 'off' : (k.info?.name ?? 'on').slice(0, 18))}
          </Box>
          {insights}
        </Box>

        {/* ── Draft ──────────────────────────────── */}
        {/* The box is always drawn: it never depends on a draft or on work in progress. */}
        {(
          <Box flexDirection="column" gap={1} borderStyle="round" borderColor={busy ? 'warning' : hasDraft ? 'claude' : 'subtle'} padding={1}>
            <Box flexDirection="row" justifyContent="space-between">
              {label(!hasDraft ? 'Write a prompt' : d.kind === 'next' ? 'Suggested next step' : 'Improved prompt')}
              <Text size="caption" color="subtle" tabular>
                {d.kind === 'first' && d.original !== ''
                  ? `${words(d.original)} → ${words(current())} words`
                  : `${words(current())} words`}
              </Text>
            </Box>
            {/* Work in progress colours this box, where the person is looking, and adds no box above it. */}
            {busy && (
              <Text size="footnote" color="warning">
                ● {model.label} ({effort}) is rewriting your prompt…
              </Text>
            )}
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
              key={boxKey}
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
              key={`notes${d.gen ? `-${d.gen}` : ''}`}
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
                    gen: (x.gen ?? 0) + 1,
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
                  // Nothing typed, but Claude said something: draft the reply to it (answers, decisions).
                  const canReply = s.decide && d.lastAnswer !== '' && !hasDraft
                  if (busy || running || (!text && !canReply)) {
                    if (!text) void update($, draft, (x): Draft => ({ ...x, message: 'Nothing to improve: type a prompt first.' }))
                    return
                  }
                  void improveOnly($, text, false, canReply)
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
                  void update($, draft, (x): Draft => ({ ...x, improved: `${base}\n${add}`, message: '', gen: (x.gen ?? 0) + 1 }))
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
                  return update($, draft, (x): Draft => ({ ...EMPTY, lastOrigin: x.lastOrigin, lastAnswer: x.lastAnswer, gen: (x.gen ?? 0) + 1, message: 'Discarded.' }))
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

        {/* ── Agents at work: its own line, just above Settings ── */}
        {section('sec-agents', `Agents working (${live.rows.length})`, s.secAgents, { secAgents: !s.secAgents })}
        {s.secAgents && (
          <Box key="agents" flexDirection="column">
            {live.rows.length === 0 && (
              <Text size="footnote" color="subtle">No agent is working right now.</Text>
            )}
            {live.rows.slice(0, 20).map((a, i) => (
              <Text key={`ag-${i}`} size="footnote">
                {a.isWorkflow ? '⚙ ' : '• '}
                {a.name} <Text color="subtle">({a.isWorkflow ? `workflow · ${a.type}` : a.type})</Text>
              </Text>
            ))}
            {live.rows.length > 20 && (
              <Text size="footnote" color="subtle">and {live.rows.length - 20} more</Text>
            )}
          </Box>
        )}

        {/* ── Settings ───────────────────────────── */}
        <Box flexDirection="column" gap={1} borderStyle="round" borderColor="subtle" borderDimColor padding={1}>
          {label('Settings')}
          {section('sec-options', 'Options', s.secOptions, { secOptions: !s.secOptions })}
          {s.secOptions && (
            <Box key="opts" flexDirection="column" gap={1}>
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
              value={s.kbOn ? 'on' : 'off'}
              options={[
                { value: 'off', label: 'Chat only' },
                { value: 'on', label: 'Chat + KB' },
              ]}
              onSelect={v => void saveSettings($, { kbOn: v === 'on' }).then(() => refreshKb($))}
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
            <Text size="footnote" color="subtle">Effort: how hard it thinks. Higher is better, slower and uses more of your plan.</Text>
            </Box>
          )}
          {section('sec-checks', 'Checkboxes', s.secChecks, { secChecks: !s.secChecks })}
          {s.secChecks && (
            <Box key="checks" flexDirection="column" gap={1}>
            {check('chk-chat', s.improveChat, 'Also improve what I type in the main chat', { improveChat: !s.improveChat })}
            {check('chk-playbook', s.usePlaybook, 'Use the prompt engineer playbook', { usePlaybook: !s.usePlaybook })}
            {check('chk-autoclose', s.autoClose, 'Ask Claude to wrap up when I go quiet', { autoClose: !s.autoClose })}
            {check('chk-decide', s.decide, 'Let the buttons answer, propose & decide', { decide: !s.decide })}
          {check('chk-list', s.listRequests, 'Ask Claude to list my requests & status', { listRequests: !s.listRequests })}
            {check('chk-parallel', s.parallel, 'Ask Claude to work in parallel, no collisions', { parallel: !s.parallel })}
            {modeCheck('chk-audit', s.auditMode, 'Enable Project Audit & Security Review', 'Allow Claude to inspect project files, evaluate security, identify inefficiencies, and recommend improvements without modifying files. Runs on its own, area by area, until the full report is done.', 'auditMode')}
            {modeCheck('chk-auto', s.autoMode, 'Enable Automode', 'Allow Claude to independently execute multi-step tasks, make documented decisions, test results, and continue until completion without continuous user supervision. When Claude finishes a turn, the panel answers its questions and sends the next step for you (up to 25 rounds); type anything to take over.', 'autoMode')}
            </Box>
          )}
          {section('sec-projects', 'Projects', s.secProjects, { secProjects: !s.secProjects })}
          {s.secProjects && (
            <Box key="kb-projects" flexDirection="column" gap={1}>
            <Select
              key="sel-project"
              label="Project"
              value={s.kbProject}
              options={[
                { value: 'auto', label: "This session's folder (automatic)" },
                ...k.projects.map(pr => ({ value: pr.path, label: pr.name })),
                ...(s.kbProject !== 'auto' && !k.projects.some(pr => pr.path === s.kbProject)
                  ? [{ value: s.kbProject, label: baseName(s.kbProject) }]
                  : []),
              ]}
              onSelect={v => void saveSettings($, { kbProject: v, kbOn: true }).then(() => refreshKb($))}
            />
            <Text key="kb-count" size="footnote" color="subtle">
              {k.note !== ''
                ? k.note
                : k.projects.length === 0
                  ? 'No projects listed yet. Press Find my projects, or add a folder below.'
                  : `${k.projects.length} project${k.projects.length === 1 ? '' : 's'} in the list. Choosing one turns Knowledge on.`}
            </Text>
            <Button key="kb-find" variant="secondary" onPress={() => void findProjects($)}>
              Find my projects
            </Button>
            <Input
              key="kb-add"
              rows={1}
              value=""
              placeholder="Add a project folder (full path), then Enter"
              onInput={v => {
                addText = v
              }}
              onSubmit={v => void addProject($, v || addText)}
              submitLabel="add"
            />
            {s.kbOn && (
              <Box key="kb" flexDirection="column" gap={1}>
                <Text key="kb-status" size="footnote" color="subtle">
                  {k.busy !== ''
                    ? k.busy
                    : !k.info || k.info.files < 0
                      ? 'Not scanned yet: the files are listed on the first prompt, or press Scan files.'
                      : `${k.info.name}: ${k.info.files} files (.md, .csv, skills), ${kchars(k.info.chars)} chars${k.info.isCut ? ', list cut at the limit' : ''}. Each prompt reads only the parts it needs.`}
                </Text>
                <Box flexDirection="row" gap={1} flexWrap="wrap">
                  <Button key="kb-scan" variant="secondary" onPress={() => void refreshKb($, true)}>
                    Scan files
                  </Button>
                  {suggested && suggested.model !== s.model && (
                    <Button key="kb-suggest" variant="secondary" onPress={() => void saveSettings($, { model: suggested.model })}>
                      Use {MODELS[suggested.model]?.label ?? suggested.model}
                    </Button>
                  )}
                </Box>
                {suggested && (
                  <Text key="kb-suggest-why" size="footnote" color="subtle">
                    Suggested engineer: {MODELS[suggested.model]?.label ?? suggested.model} ({suggested.why}).
                  </Text>
                )}
                {k.read.length > 0 && (
                  <Box key="kb-read" flexDirection="column">
                    {label('Read for the last prompt')}
                    {k.read.slice(0, 10).map((r, i) => (
                      <Box key={`kb-r-${i}`} flexDirection="row" gap={1} flexWrap="wrap" alignItems="center">
                        <Text size="footnote">
                          {r.p} · {kchars(r.used)} of {kchars(r.of)}
                        </Text>
                        <Button key={`kb-pin-${i}`} variant="secondary" onPress={() => void setPref($, r.p, k.pins.includes(r.p) ? 'clear' : 'pin')}>
                          {k.pins.includes(r.p) ? 'Always ■' : 'Always □'}
                        </Button>
                        <Button key={`kb-skip-${i}`} variant="secondary" onPress={() => void setPref($, r.p, 'skip')}>
                          Never
                        </Button>
                      </Box>
                    ))}
                  </Box>
                )}
                {(k.pins.length > 0 || k.skips.length > 0) && (
                  <Box key="kb-prefs" flexDirection="column">
                    {k.pins.slice(0, 8).map((p0, i) => (
                      <Box key={`kb-p-${i}`} flexDirection="row" gap={1} alignItems="center">
                        <Text size="footnote" color="subtle">always: {p0}</Text>
                        <Button key={`kb-unpin-${i}`} variant="secondary" onPress={() => void setPref($, p0, 'clear')}>✕</Button>
                      </Box>
                    ))}
                    {k.skips.slice(0, 8).map((p0, i) => (
                      <Box key={`kb-s-${i}`} flexDirection="row" gap={1} alignItems="center">
                        <Text size="footnote" color="subtle">never: {p0}</Text>
                        <Button key={`kb-unskip-${i}`} variant="secondary" onPress={() => void setPref($, p0, 'clear')}>✕</Button>
                      </Box>
                    ))}
                  </Box>
                )}
              </Box>
            )}
            </Box>
          )}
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
