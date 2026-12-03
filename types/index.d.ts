export type Settings = {
  // Also improve what is typed in the main chat (sent without a review).
  improveChat: boolean
  // Add the shipped playbook (skills/prompt-engineering/SKILL.md) to the coach's instructions.
  usePlaybook: boolean
  // Send one wrap-up message when the user goes quiet and the cache or context calls for it.
  autoClose: boolean
  // Where knowledge comes from: 'none' (chat text only), 'auto' (the session's folder) or a project folder's full path.
  kbProject: string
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
}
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
}
// The record the optional session-insights mod keeps (read-only here).
export type InsightsTurn = { at: number; ttlMs: number; model: string; activeMs: number }

declare module 'claude-code' {
  interface PluginState {
    'session-insights': { turn: InsightsTurn | null; tick: number }
    'senior-prompt-engineer': { settings: Shaped<Settings>; draft: Shaped<Draft>; progress: Shaped<string[]>; turnActive: boolean; kb: Shaped<KbState>; selfCheck: { done: boolean; asked: boolean; askedContext?: boolean; lastUserAt: number } }
  }
}
