export type Settings = {
  // Also improve what is typed in the main chat (sent without a review).
  improveChat: boolean
  // Add the shipped playbook (skills/prompt-engineering/SKILL.md) to the coach's instructions.
  usePlaybook: boolean
  // Send one wrap-up message when the user goes quiet and the cache or context calls for it.
  autoClose: boolean
  // Whether the coach also gets the project's rules and files.
  kbOn: boolean
  // Which project: 'auto' (the session's folder) or a project folder's full path.
  kbProject: string
  // Add a line to what the person sends asking for a status list of every request so far.
  listRequests: boolean
  // Add a line to what the person sends asking for independent work to be split across agents, each owning its own files.
  parallel: boolean
  // Project Audit & Security Review: adds the audit line, and refuses file-changing tools (read-only).
  auditMode: boolean
  // Automode: adds a line asking Claude to keep going to a verified finish within the safety limits.
  autoMode: boolean
  // The improve buttons also answer the agent's questions, ask for proposals and decide, not only rewrite.
  decide: boolean
  // Which of the three Settings sections are open; all start closed.
  secOptions: boolean
  secChecks: boolean
  secProjects: boolean
  // Whether the list of working agents under the header is open.
  secAgents: boolean
  model: string
  effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  quiet: boolean
  collapsed: boolean
}
export type Draft = {
  status: 'idle' | 'thinking' | 'ready' | 'error'
  kind: 'first' | 'next'
  original: string
  improved: string
  goal: string
  message: string
  active: boolean
  lastOrigin: string
  lastAnswer: string
  // Counts sends: the text field is drawn as a new one after each, so it comes back empty.
  gen: number
}
// An agent that is working now: a subagent or teammate, or a workflow's agent.
// Autopilot's memory: rounds sent, whether this session handed off, the title's state mark,
// and its last messages (to avoid repeating itself).
export type AutoState = { rounds: number; handoff: boolean; mark: string; recent: string[] }
export type AgentRow = { id: string; name: string; type: string; isWorkflow: boolean }
export type AgentsLive = { rows: AgentRow[]; workflows: number }
// One knowledge file in a project's index: path (relative to the project, or ~/... for the
// person's own), kind, size in bytes, and its headings or column names.
export type KbFile = { p: string; k: 'md' | 'csv'; n: number; h: string[] }
export type KbIndex = { root: string; at: number; files: KbFile[]; isCut: boolean }
export type KbProject = { path: string; name: string }
// What of a file went into the last prompt: characters used, of how many.
export type KbRead = { p: string; used: number; of: number }
export type KbState = {
  projects: KbProject[]
  info: { root: string; name: string; files: number; chars: number; at: number; isCut: boolean } | null
  read: KbRead[]
  pins: string[]
  skips: string[]
  busy: string
  // What Find my projects or Add a folder last said.
  note: string
}
// The record the optional session-insights mod keeps (read-only here).
export type InsightsTurn = { at: number; ttlMs: number; model: string; activeMs: number }

declare module 'claude-code' {
  interface PluginState {
    'session-insights': { turn: InsightsTurn | null; tick: number }
    'senior-prompt-engineer': { settings: Shaped<Settings>; draft: Shaped<Draft>; progress: Shaped<string[]>; turnActive: boolean; kb: Shaped<KbState>; agents: Shaped<AgentsLive>; auto: Shaped<AutoState>; selfCheck: { done: boolean; asked: boolean; askedContext?: boolean; lastUserAt: number } }
  }
}
