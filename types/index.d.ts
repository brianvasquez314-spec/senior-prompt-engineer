export type Settings = {
  // Also improve what is typed in the main chat (sent without a review).
  improveChat: boolean
  // Add the shipped playbook (skills/prompt-engineering/SKILL.md) to the coach's instructions.
  usePlaybook: boolean
  // Send one wrap-up message when the user goes quiet and the cache or context calls for it.
  autoClose: boolean
  useKb: boolean
  model: string
  effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  quiet: boolean
  strictImprove: boolean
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
// The record the optional session-insights mod keeps (read-only here).
export type InsightsTurn = { at: number; ttlMs: number; model: string; activeMs: number }

declare module 'claude-code' {
  interface PluginState {
    'session-insights': { turn: InsightsTurn | null; tick: number }
    'senior-prompt-engineer': { settings: Shaped<Settings>; draft: Shaped<Draft>; progress: Shaped<string[]>; turnActive: boolean; selfCheck: { done: boolean; asked: boolean; askedContext?: boolean; lastUserAt: number } }
  }
}
