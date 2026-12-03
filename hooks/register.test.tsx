import { expect, test } from 'claude-code/testing'
import { AUDIT, AUTO, AUTO_MAX_ROUNDS, auditBlocks, autoHold, autoShouldRun, withModeLines } from './register'

// The three Settings sections start closed; most tests work the controls inside them.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const openSections = async ($: any) => {
  const ui = await $.ui.mount(PANE_AT(70))
  for (const key of ['sec-options', 'sec-checks', 'sec-projects']) await ui.press({ key })
  for (let i = 0; i < 60; i++) await Promise.resolve()
  await ui.unmount()
}

const pane = (bodyColumns: number, surface: 'terminal' | 'desktop' | 'vscode' | 'mobile') =>
  ({
    plugin: 'senior-prompt-engineer',
    component: 'Pane',
    requestId: 'senior-prompt-engineer',
    surface,
    props: {
      title: 'Senior Prompt Engineer',
      isFocused: false,
      bodyColumns,
      placement: 'dock',
      scroll: { offset: 0, bodyRows: 60 },
      view: {},
    },
  }) as const

test('the pane draws its title and every setting at phone, tablet and desktop widths', async ($, on) => {
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await openSections($)

  for (const [cols, surface] of [
    [36, 'mobile'],
    [70, 'desktop'],
    [120, 'desktop'],
  ] as const) {
    const ui = await $.ui.mount(pane(cols, surface))
    expect((await ui.find({ type: 'Text', text: /^Senior Prompt Engineer$/ }))?.text).toBe('Senior Prompt Engineer')
    expect(await ui.find({ type: 'Text', text: /Prompt Coach/i })).toBeUndefined()
    expect(await ui.find({ key: 'sel-mode' })).toBeUndefined() // the three-way mode is gone
    expect(await ui.find({ key: 'chk-strict' })).toBeUndefined() // the light edit is a button now
    expect((await ui.find({ key: 'improve-light' }))?.text).toMatch(/^Light Edit$/)
    expect(await ui.find({ type: 'Text', text: /PAUSED/ })).toBeUndefined()
    for (const k of ['sel-model', 'sel-effort', 'sel-kb', 'sel-quiet', 'chk-chat', 'chk-playbook', 'chk-autoclose', 'chk-list', 'sel-project', 'kb-find', 'kb-add']) {
      expect(await ui.find({ key: k })).toBeDefined()
    }
    await ui.unmount()
  }
})

test('a coach failure shows a toast and the reason, and sends the original', async ($, on) => {
  const toasts: string[] = []
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', (_, e) => {
    toasts.push(String((e as { text?: string }).text ?? e))
    return { value: undefined }
  })
  on('store.get', (_, e) =>
    (e as { key?: string }).key === 'settings'
      ? { value: { mode: 'rewrite', model: 'sonnet', effort: 'max' } }
      : { value: true },
  )
  on('store.set', () => ({ value: undefined }))
  on('model.complete', () => ({
    value: { isAnswered: false, reason: 'api-error', status: 400, error: 'forced test failure', usage: {} } as never,
  }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await openSections($)

  const sent = await $.prompt.submit({ text: 'fix the login button' } as never)

  expect(sent.text).toBe('fix the login button')
  expect(toasts.join(' ')).toMatch(/could not improve it \(API error 400: forced test failure\)/)
  const ui = await $.ui.mount(pane(70, 'desktop'))
  expect((await ui.find({ type: 'Text', text: /Not improved: API error 400/ }))?.text).toMatch(/forced test failure/)
  await ui.unmount()
})

test('with Suggestions off (the default) a finished turn makes no model call', async ($, on) => {
  let calls = 0
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('store.get', (_, e) =>
    (e as { key?: string }).key === 'settings' ? { value: { mode: 'rewrite' } } : { value: true },
  )
  on('store.set', () => ({ value: undefined }))
  on('model.complete', () => {
    calls++
    return { value: { isAnswered: true, text: 'improved', usage: {} } as never }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.complete', (_, e) => ({ ...(e as object), text: '' }) as never)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await openSections($)
  await $.prompt.submit({ text: 'fix it' } as never)
  expect(calls).toBe(1) // the improvement you asked for by sending
  await $.turn.complete({ answer: 'done', reason: 'answer', turnId: 't1', durationMs: 1, isAborted: false } as never)
  expect(calls).toBe(1) // nothing automatic afterwards
  const ui = await $.ui.mount({
    plugin: 'senior-prompt-engineer',
    component: 'Pane',
    requestId: 'senior-prompt-engineer',
    surface: 'desktop',
    props: { title: 't', isFocused: false, bodyColumns: 70, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
  } as never)
  expect(await ui.find({ key: 'sel-autonext' })).toBeUndefined() // no automatic suggestions setting any more
  expect(await ui.find({ key: 'sel-quiet' })).toBeDefined()
  await ui.unmount()
})

test('quiet chat hides tool rows and in-between notes but keeps the final answer', async ($, on) => {
  on('store.get', () => ({ value: undefined }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine row</Text>
  })
  on('state.get', (_, e) =>
    (e as { key?: string }).key === 'progress'
      ? { value: { value: { shape: 'progress-1', value: ['Checking the tests now.'] }, version: 1 } }
      : { value: { value: undefined, version: 0 } },
  )
  const tool = await $.ui.mount({ plugin: 'senior-prompt-engineer', component: 'ToolGroup', requestId: 'g1', surface: 'desktop', props: { calls: [], isActive: false, isExpanded: false } } as never)
  expect(await tool.find({ type: 'Text', text: /engine row/ })).toBeUndefined()
  await tool.unmount()
  const note = await $.ui.mount({ plugin: 'senior-prompt-engineer', component: 'AssistantMessage', requestId: 'm1', surface: 'desktop', props: { text: 'Checking the tests now.', isFirstOfReply: true } } as never)
  expect(await note.find({ type: 'Text', text: /engine row/ })).toBeUndefined()
  await note.unmount()
  const final = await $.ui.mount({ plugin: 'senior-prompt-engineer', component: 'AssistantMessage', requestId: 'm2', surface: 'desktop', props: { text: 'All done, here is the result.', isFirstOfReply: true } } as never)
  expect((await final.find({ type: 'Text', text: /engine row/ }))?.text).toBe('engine row')
  await final.unmount()
})

const PANE_AT = (bodyColumns: number) =>
  ({
    plugin: 'senior-prompt-engineer',
    component: 'Pane',
    requestId: 'senior-prompt-engineer',
    surface: 'desktop',
    props: { title: 't', isFocused: false, bodyColumns, placement: 'dock', scroll: { offset: 0, bodyRows: 400 }, view: {} },
  }) as never

for (const status of ['idle', 'thinking', 'ready', 'error'] as const) {
  test(`the text box is drawn when a saved draft is "${status}" (old sessions included), at 36/70/120 columns`, async ($, on) => {
    on('state.get', (_, e) =>
      (e as { key?: string }).key === 'draft'
        ? {
            value: {
              value: {
                shape: 'draft-2',
                value: { status, kind: 'first', original: 'x', improved: status === 'ready' ? 'better x' : '', notes: '', goal: '', rounds: 0, message: '', active: false, lastOrigin: '' },
              },
              version: 1,
            },
          }
        : { value: { value: undefined, version: 0 } },
    )
    for (const cols of [36, 70, 120]) {
      const ui = await $.ui.mount(PANE_AT(cols))
      expect(await ui.find({ key: 'improved' })).toBeDefined()
      await ui.unmount()
    }
  })
}

test('Improve and review puts the improved text in the panel only, and the edited text is what gets sent', async ($, on) => {
  const fills: string[] = []
  const submitted: string[] = []
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('prompt.fill', (_, e) => {
    fills.push(String((e as { text?: string }).text))
    return { isFilled: true } as never
  })
  on('store.get', (_, e) => ((e as { key?: string }).key === 'settings' ? { value: { mode: 'review' } } : { value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('model.complete', () => ({ value: { isAnswered: true, text: 'IMPROVED', usage: {} } as never }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => {
    submitted.push(e.text)
    return { text: e.text }
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await openSections($)

  // Without the main-chat checkbox the chat is never touched: it goes as written, no model call.
  const passed = await $.prompt.submit({ text: 'typed in chat' } as never)
  expect(passed.text).toBe('typed in chat')
  expect(submitted).toContain('typed in chat')
  submitted.length = 0
  {
    const u0 = await $.ui.mount(PANE_AT(70))
    await u0.input({ key: 'improved', text: 'rough idea', kind: 'change' })
    await u0.unmount()
    const u1 = await $.ui.mount(PANE_AT(70))
    await u1.press({ key: 'improve' })
    await u1.unmount()
  }
  for (let i = 0; i < 500; i++) await Promise.resolve()
  let ui = await $.ui.mount(PANE_AT(70))
  const box = await ui.find({ key: 'improved' })
  expect((box?.props as { value?: string })?.value).toBe('IMPROVED')
  expect(fills).toEqual([]) // the chat input is never touched

  // Edge: empty text sends nothing.
  await ui.input({ key: 'improved', text: '   ', kind: 'submit' })
  expect(submitted.filter(t => t.trim() === '')).toEqual([])

  // The edited text is what is sent (Approve & send), not the original improved text.
  const long = 'EDITED ' + 'x'.repeat(5000)
  await ui.input({ key: 'improved', text: long, kind: 'change' })
  await ui.unmount()
  ui = await $.ui.mount(PANE_AT(70))
  await ui.press({ key: 'approve' })
  for (let i = 0; i < 200; i++) await Promise.resolve()
  expect(submitted).toContain(long)
  expect(submitted).not.toContain('IMPROVED')

  // Edge: sending twice. After a send the draft is gone, so Approve is no longer there to send it again.
  const count = submitted.length
  const again = await ui.find({ key: 'approve' })
  expect(again).toBeUndefined()
  expect(submitted.length).toBe(count)
  await ui.unmount()
})

test('buttons: ask-next runs only on click, Improve and send skips review without changing the mode, Add as new lines appends', async ($, on) => {
  let calls = 0
  const submitted: string[] = []
  const saved: unknown[] = []
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('store.get', (_, e) => ((e as { key?: string }).key === 'settings' ? { value: { mode: 'review' } } : { value: undefined }))
  on('store.set', (_, e) => {
    saved.push(e)
    return { value: undefined }
  })
  on('model.complete', (_, e) => {
    calls++
    const p = String((e as { prompt?: unknown }).prompt)
    return { value: { isAnswered: true, text: p.includes('EXECUTOR') ? 'ASK THIS NEXT' : 'IMPROVED', usage: {} } as never }
  })
  on('session.usage', () => ({ value: { context: { tokens: 82000, window: 200000, percent: 41 } } as never }))
  const NOW = 1_800_000_000_000
  on('clock.now', () => ({ value: NOW }))
  // session-insights' own record: last reply 5 min ago, 1-hour cache.
  on('state.get', (_, e, next) => {
    const k = e as { plugin?: string; key?: string }
    if (k.plugin === 'session-insights' && k.key === 'turn')
      return { value: { value: { at: NOW - 5 * 60_000, ttlMs: 60 * 60_000, model: 'claude-opus-5-5', activeMs: 0 }, version: 3 } } as never
    return next(e)
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => {
    submitted.push(e.text)
    return { text: e.text }
  })
  on('turn.complete', (_, e) => ({ ...(e as object), text: '' }) as never)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await openSections($)

  // A finished answer costs nothing: no model call.
  await $.turn.complete({ answer: 'I did tasks 1 and 2.', reason: 'answer', turnId: 't1', durationMs: 1, isAborted: false } as never)
  expect(calls).toBe(0)

  // The 41% case: session-insights' line, cache read from its record, never "unknown".
  let ui = await $.ui.mount(PANE_AT(70))
  expect((await ui.find({ type: 'Text', text: /KEEP GOING/ }))?.text).toMatch(/KEEP GOING/)
  expect((await ui.find({ type: 'Text', text: /^55 min left$/ }))?.text).toBe('55 min left')
  const ctxText = await ui.find({ type: 'Text', text: /^41%$/ })
  expect((ctxText?.props as { color?: string })?.color).toBe('yellow')
  expect(await ui.find({ type: 'Text', text: /unknown/ })).toBeUndefined()

  // Ask next: one call, only on click.
  await ui.press({ key: 'ask-next' })
  for (let i = 0; i < 300; i++) await Promise.resolve()
  expect(calls).toBe(1)
  await ui.unmount()
  ui = await $.ui.mount(PANE_AT(70))
  expect(((await ui.find({ key: 'improved' }))?.props as { value?: string }).value).toBe('ASK THIS NEXT')

  // Improve and send, with the mode on Review first: sent at once, mode untouched.
  await ui.press({ key: 'improve-send' })
  for (let i = 0; i < 300; i++) await Promise.resolve()
  expect(submitted).toContain('IMPROVED')
  expect(saved.filter(x => JSON.stringify(x).includes('"mode"'))).toEqual([])
  await ui.unmount()
})

test('Add as new lines keeps the text and adds the notes below, with no model call', async ($, on) => {
  let calls = 0
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('store.get', (_, e) => ((e as { key?: string }).key === 'settings' ? { value: { mode: 'review' } } : { value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('model.complete', () => {
    calls++
    return { value: { isAnswered: true, text: 'LINE ONE', usage: {} } as never }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await openSections($)
  {
    const u0 = await $.ui.mount(PANE_AT(70))
    await u0.input({ key: 'improved', text: 'rough', kind: 'change' })
    await u0.unmount()
    const u1 = await $.ui.mount(PANE_AT(70))
    await u1.press({ key: 'improve' })
    await u1.unmount()
  }
  for (let i = 0; i < 300; i++) await Promise.resolve()
  expect(calls).toBe(1)
  let ui = await $.ui.mount(PANE_AT(70))
  await ui.input({ key: 'notes', text: 'LINE TWO', kind: 'change' })
  await ui.unmount()
  ui = await $.ui.mount(PANE_AT(70))
  await ui.press({ key: 'append' })
  await ui.unmount()
  ui = await $.ui.mount(PANE_AT(70))
  expect(((await ui.find({ key: 'improved-1' }))?.props as { value?: string }).value).toBe('LINE ONE\nLINE TWO')
  expect(((await ui.find({ key: 'notes-1' }))?.props as { value?: string }).value).toBe('') // the notes field is emptied
  expect(calls).toBe(1) // no extra model call
  await ui.unmount()
})

test('the buttons sit in one row; Add as new lines only shows once an improved prompt is there', async ($, on) => {
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('store.get', (_, e) => ((e as { key?: string }).key === 'settings' ? { value: { mode: 'review' } } : { value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('model.complete', () => ({ value: { isAnswered: true, text: 'BETTER', usage: {} } as never }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await openSections($)

  for (const cols of [36, 70, 120]) {
    const ui = await $.ui.mount(PANE_AT(cols))
    for (const k of ['improve', 'improve-light', 'improve-send']) expect(await ui.find({ key: k })).toBeDefined()
    expect(await ui.find({ key: 'ask-next' })).toBeUndefined() // no final answer yet
    expect(await ui.find({ key: 'append' })).toBeUndefined() // hidden before any improvement
    await ui.unmount()
  }

  // Improve from the panel: improves without sending, then Add as new lines appears.
  let ui = await $.ui.mount(PANE_AT(70))
  await ui.input({ key: 'improved', text: 'rough', kind: 'change' })
  await ui.unmount()
  ui = await $.ui.mount(PANE_AT(70))
  await ui.press({ key: 'improve' })
  for (let i = 0; i < 300; i++) await Promise.resolve()
  await ui.unmount()
  for (const cols of [36, 70, 120]) {
    ui = await $.ui.mount(PANE_AT(cols))
    expect(((await ui.find({ key: 'improved' }))?.props as { value?: string }).value).toBe('BETTER')
    for (const k of ['improve', 'improve-send', 'append']) expect(await ui.find({ key: k })).toBeDefined()
    await ui.unmount()
  }

  // Discard resets the draft: Add as new lines hides again.
  ui = await $.ui.mount(PANE_AT(70))
  await ui.press({ key: 'discard' })
  await ui.unmount()
  ui = await $.ui.mount(PANE_AT(70))
  expect(await ui.find({ key: 'append' })).toBeUndefined()
  await ui.unmount()
})

test('the light-edit button fixes spelling/structure/order only, sends it at once, and saves no setting', async ($, on) => {
  const systems: string[] = []
  const submitted: string[] = []
  const saved: unknown[] = []
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  // A value an older version saved: it must not switch the normal buttons to the light edit.
  on('store.get', (_, e) => ((e as { key?: string }).key === 'settings' ? { value: { strictImprove: true } } : { value: undefined }))
  on('store.set', (_, e) => {
    saved.push(e)
    return { value: undefined }
  })
  on('model.complete', (_, e) => {
    systems.push(String((e as { system?: unknown }).system))
    return { value: { isAnswered: true, text: 'FIXED', usage: {} } as never }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => {
    submitted.push(e.text)
    return { text: e.text }
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await openSections($)

  const run = async (key: string) => {
    const u0 = await $.ui.mount(PANE_AT(70))
    await u0.input({ key: 'improved', text: 'fix teh buton', kind: 'change' })
    await u0.unmount()
    const u1 = await $.ui.mount(PANE_AT(70))
    await u1.press({ key })
    await u1.unmount()
    for (let i = 0; i < 300; i++) await Promise.resolve()
  }

  // Improve and review: the full senior prompt engineer instructions.
  await run('improve')
  expect(systems[0]).toMatch(/senior prompt engineer/)

  expect(submitted).toEqual([]) // Improve & Review never sends

  // The light-edit button: copy-editor rules only, sent at once with no review, nothing saved.
  await run('improve-light')
  expect(systems[1]).toMatch(/copy editor/)
  expect(systems[1]).toMatch(/Do NOT add anything/)
  expect(submitted).toEqual(['FIXED'])
  const ui = await $.ui.mount(PANE_AT(70))
  expect(await ui.find({ key: 'approve' })).toBeUndefined() // nothing left waiting for review
  // It is the last of the three buttons.
  const row = (await ui.find({ key: 'actions' })) as { children?: Array<{ key?: string }> } | undefined
  const keys = (row?.children ?? []).map(c => c.key).filter(k => k && k.startsWith('improve'))
  if (keys.length) expect(keys).toEqual(['improve', 'improve-send', 'improve-light'])
  await ui.unmount()
  expect(saved.filter(x => JSON.stringify(x).includes('strictImprove'))).toEqual([])
})

test('the box key sends as written: no improve call, available from the start', async ($, on) => {
  let calls = 0
  const submitted: string[] = []
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('store.get', (_, e) => ((e as { key?: string }).key === 'settings' ? { value: { mode: 'review' } } : { value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('model.complete', () => {
    calls++
    return { value: { isAnswered: true, text: 'BETTER', usage: {} } as never }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => {
    submitted.push(e.text)
    return { text: e.text }
  })
  on('turn.start', (_, e) => e as never)
  on('turn.complete', (_, e) => ({ ...(e as object), text: '' }) as never)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await openSections($)
  let ui = await $.ui.mount(PANE_AT(70))
  expect(((await ui.find({ key: 'improved' }))?.props as { submitLabel?: string }).submitLabel).toBe('send as written')
  await ui.input({ key: 'improved', text: 'exactly this', kind: 'submit' })
  for (let i = 0; i < 300; i++) await Promise.resolve()
  await ui.unmount()
  expect(submitted).toEqual(['exactly this'])
  expect(calls).toBe(0)
  // The box comes back empty: it is drawn as a new field, so the sent text does not stay in it.
  ui = await $.ui.mount(PANE_AT(70))
  expect(await ui.find({ key: 'improved' })).toBeUndefined()
  expect(((await ui.find({ key: 'improved-1' }))?.props as { value?: string }).value).toBe('')
  await ui.unmount()

  // "What should I ask next?" only after the final answer.
  await $.turn.start({ turnId: 't1' } as never)
  ui = await $.ui.mount(PANE_AT(70))
  expect(await ui.find({ key: 'ask-next' })).toBeUndefined()
  await ui.unmount()
  await $.turn.complete({ answer: 'Done: all tasks.', reason: 'answer', turnId: 't1', durationMs: 1, isAborted: false } as never)
  ui = await $.ui.mount(PANE_AT(70))
  expect(await ui.find({ key: 'ask-next' })).toBeDefined()
  expect((await ui.find({ key: 'improve' }))?.text).toMatch(/Improve & Review/)
  await ui.unmount()
})

import { excerpt, headingsOf, indexText, looksSecret, migrateSettings, parsePick, pathsIn, shouldSelfCheck, suggestModel, termsFrom } from './register'

test('closing self-check fires only when idle, not done, and cooling or at 50% context', () => {
  const base = { enabled: true, done: false, asked: false, askedContext: false, working: false, idleMs: 5 * 60_000, cacheLeftMs: 8 * 60_000, contextPct: 20, userTurns: 4 }
  expect(shouldSelfCheck(base)).toBe(true) // cooling (8 min left)
  expect(shouldSelfCheck({ ...base, cacheLeftMs: 40 * 60_000 })).toBe(false) // still warm, low context
  expect(shouldSelfCheck({ ...base, cacheLeftMs: 40 * 60_000, contextPct: 51 })).toBe(true) // 50% line
  expect(shouldSelfCheck({ ...base, done: true })).toBe(false) // already marked done
  expect(shouldSelfCheck({ ...base, asked: true })).toBe(false) // asked once this idle stretch
  expect(shouldSelfCheck({ ...base, working: true })).toBe(false) // Claude still working
  expect(shouldSelfCheck({ ...base, idleMs: 60_000 })).toBe(false) // the user wrote a minute ago
  expect(shouldSelfCheck({ ...base, userTurns: 0 })).toBe(false) // empty session
  expect(shouldSelfCheck({ ...base, enabled: false })).toBe(false) // the setting is off
  // Past 50% it asks once per session, not after every pause.
  expect(shouldSelfCheck({ ...base, cacheLeftMs: 40 * 60_000, contextPct: 60, askedContext: true })).toBe(false)
})

test('Collapse hides the whole panel and leaves a button above the prompt; that button brings it back', async ($, on) => {
  let stored: Record<string, unknown> | undefined
  let opens = 0
  let closes = 0
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', () => {
    opens++
    return { value: { isPlaced: true } }
  })
  on('ui.close', () => {
    closes++
    return { value: undefined } as never
  })
  on('store.get', (_, e) => ((e as { key?: string }).key === 'settings' ? { value: stored } : { value: undefined }))
  on('store.set', (_, e) => {
    const x = e as { key?: string; value?: Record<string, unknown> }
    if (x.key === 'settings') stored = x.value
    return { value: undefined }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await openSections($)
  expect(opens).toBe(1)
  const BAND = { plugin: 'senior-prompt-engineer', component: 'AbovePrompt', requestId: 'band', surface: 'desktop', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 80, scroll: { offset: 0, bodyRows: 10 } } } as never

  // Shown: no button above the prompt.
  let band = await $.ui.mount(BAND)
  expect(await band.find({ key: 'pe-open' })).toBeUndefined()
  await band.unmount()

  const ui = await $.ui.mount(PANE_AT(70))
  expect(await ui.find({ key: 'improved' })).toBeDefined()
  await ui.press({ key: 'collapse' })
  for (let i = 0; i < 100; i++) await Promise.resolve()
  await ui.unmount()
  expect(stored?.collapsed).toBe(true) // saved: stays hidden in the next session
  expect(closes).toBe(1) // the panel itself is closed, not shortened

  band = await $.ui.mount(BAND)
  expect((await band.find({ key: 'pe-open' }))?.text).toMatch(/Prompt Engineer/)
  await band.press({ key: 'pe-open' })
  for (let i = 0; i < 100; i++) await Promise.resolve()
  await band.unmount()
  expect(stored?.collapsed).toBe(false)
  expect(opens).toBe(2)
})

test('at 52% context with a warm cache the badge says WRAP UP, not KEEP GOING', async ($, on) => {
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('session.usage', () => ({ value: { context: { tokens: 104000, window: 200000, percent: 52 } } as never }))
  const NOW = 1_800_000_000_000
  on('clock.now', () => ({ value: NOW }))
  on('state.get', (_, e, next) => {
    const k = e as { plugin?: string; key?: string }
    if (k.plugin === 'session-insights' && k.key === 'turn')
      return { value: { value: { at: NOW - 5 * 60_000, ttlMs: 60 * 60_000, model: 'claude-opus-5-5', activeMs: 0 }, version: 3 } } as never
    return next(e)
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await openSections($)
  const ui = await $.ui.mount(PANE_AT(70))
  const badge = await ui.find({ type: 'Text', text: /WRAP UP/ })
  expect(badge?.text).toMatch(/WRAP UP/)
  expect((badge?.props as { color?: string })?.color).toBe('yellow')
  expect(await ui.find({ type: 'Text', text: /KEEP GOING/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /^52%$/ })).toBeDefined()
  await ui.unmount()
})

test('settings saved by an older version carry over: "Improved only" becomes the main-chat checkbox', () => {
  expect(migrateSettings({ mode: 'rewrite', model: 'opus' })).toEqual({ model: 'opus', improveChat: true, autoClose: true })
  expect(migrateSettings({ mode: 'review' })).toEqual({ improveChat: false, autoClose: true })
  expect(migrateSettings({ mode: 'off' })).toEqual({ improveChat: false, autoClose: true })
  // Saved by this version: taken as it is, and a new install gets the defaults (wrap-up off).
  expect(migrateSettings({ improveChat: false, autoClose: false })).toEqual({ improveChat: false, autoClose: false })
  expect(migrateSettings({ strictImprove: true, quiet: false })).toEqual({ quiet: false }) // the old checkbox value is dropped
  expect(migrateSettings({ useKb: true })).toEqual({ kbOn: true, kbProject: 'auto' }) // the old on/off switch
  expect(migrateSettings({ useKb: false })).toEqual({ kbOn: false, kbProject: 'auto' })
  expect(migrateSettings({ kbProject: 'none' })).toEqual({ kbOn: false, kbProject: 'auto' }) // 0.3.0-0.3.1: one value for both
  expect(migrateSettings({ kbProject: '/work/shop' })).toEqual({ kbOn: true, kbProject: '/work/shop' })
  expect(migrateSettings({ kbOn: false, kbProject: '/work/shop' })).toEqual({ kbOn: false, kbProject: '/work/shop' })
  expect(migrateSettings(undefined)).toEqual({})
})

const chatSetup = (
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  on: (event: any, hook: (...args: any[]) => unknown) => unknown,
  saved: () => Record<string, unknown> | undefined,
  seen: { calls: number; systems: string[] },
) => {
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('store.get', (_, e) => ((e as { key?: string }).key === 'settings' ? { value: saved() } : { value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('model.complete', (_, e) => {
    seen.calls++
    seen.systems.push(String((e as { system?: unknown }).system))
    return { value: { isAnswered: true, text: 'IMPROVED', usage: {} } as never }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
}

test('main chat off: a message with an @file or an attachment goes exactly as written', async ($, on) => {
  const seen = { calls: 0, systems: [] as string[] }
  chatSetup(on, () => ({ improveChat: false }), seen)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await openSections($)
  expect((await $.prompt.submit({ text: 'look at @src/app.ts please' } as never)).text).toBe('look at @src/app.ts please')
  expect((await $.prompt.submit({ text: 'see this', attachments: [{ kind: 'image' }] } as never)).text).toBe('see this')
  expect(seen.calls).toBe(0)
})

test('main chat on: typed messages are improved, automatic notices are not', async ($, on) => {
  const seen = { calls: 0, systems: [] as string[] }
  chatSetup(on, () => ({ improveChat: true }), seen)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await openSections($)
  expect((await $.prompt.submit({ text: 'fix the login button' } as never)).text).toBe('IMPROVED')
  expect(seen.calls).toBe(1)
  for (const text of ['<side-sessions-event>a session finished</side-sessions-event>', '[Closing self-check, sent automatically by a mod]\nwrap up']) {
    expect((await $.prompt.submit({ text, origin: { kind: 'unclassified' } } as never)).text).toBe(text)
  }
  expect((await $.prompt.submit({ text: 'run the task', origin: { kind: 'scheduled-trigger' } } as never)).text).toBe('run the task')
  expect(seen.calls).toBe(1)
})

test('the playbook checkbox adds the shipped skill file to the instructions; the light-edit button never gets it', async ($, on) => {
  const seen = { calls: 0, systems: [] as string[] }
  chatSetup(on, () => ({ improveChat: true, usePlaybook: true }), seen)
  on('fs.read', (_, e) =>
    String((e as { path?: string }).path).endsWith('skills/prompt-engineering/SKILL.md')
      ? { value: '---\nname: prompt-engineering\ndescription: d\n---\n# PLAYBOOK BODY' as never }
      : { value: undefined as never },
  )
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await openSections($)
  await $.prompt.submit({ text: 'fix it' } as never)
  expect(seen.systems[0]).toMatch(/PLAYBOOK BODY/)
  expect(seen.systems[0]).not.toMatch(/name: prompt-engineering/) // front matter dropped

  let ui = await $.ui.mount(PANE_AT(70))
  await ui.press({ key: 'chk-playbook' })
  for (let i = 0; i < 100; i++) await Promise.resolve()
  await ui.unmount()
  await $.prompt.submit({ text: 'fix it' } as never)
  expect(seen.systems[1]).not.toMatch(/PLAYBOOK BODY/)

  ui = await $.ui.mount(PANE_AT(70))
  await ui.press({ key: 'chk-playbook' }) // back on
  for (let i = 0; i < 100; i++) await Promise.resolve()
  await ui.input({ key: 'improved', text: 'fix it', kind: 'change' })
  await ui.unmount()
  ui = await $.ui.mount(PANE_AT(70))
  await ui.press({ key: 'improve-light' })
  for (let i = 0; i < 300; i++) await Promise.resolve()
  await ui.unmount()
  expect(seen.systems[2]).toMatch(/copy editor/)
  expect(seen.systems[2]).not.toMatch(/PLAYBOOK BODY/)
})

test('without the session-insights mod the cache line is simply not drawn', async ($, on) => {
  on('store.get', () => ({ value: undefined }))
  const ui = await $.ui.mount(PANE_AT(70))
  expect(await ui.find({ type: 'Text', text: /FRESH LANE|KEEP GOING|not available/ })).toBeUndefined()
  expect(await ui.find({ key: 'improved' })).toBeDefined()
  await ui.unmount()
})

// ── Knowledge base ──────────────────────────────────────────────────────────

test('index notes: md headings, a skill description, csv columns', () => {
  expect(headingsOf('md', 'docs/rules.md', '# Rules\n\ntext\n## Billing\n### Refunds\n#### too deep')).toEqual(['Rules', 'Billing', 'Refunds'])
  expect(headingsOf('md', '.claude/skills/ship/SKILL.md', '---\nname: ship\ndescription: Ships a release.\n---\n# Ship')).toEqual(['Ships a release.', 'Ship'])
  expect(headingsOf('csv', 'kb.csv', 'id,topic,"rule"\n1,a,b')).toEqual(['id', 'topic', 'rule'])
  expect(indexText([{ p: 'docs/rules.md', k: 'md', n: 78000, h: ['Rules', 'Billing'] }])).toBe('1. docs/rules.md [md, 78k chars] Rules | Billing')
})

test('excerpt: a small file goes whole; a large md gives matching sections; a large csv gives matching rows', () => {
  expect(excerpt('md', '# A\nshort', ['zzz'], 1000)).toBe('# A\nshort')
  const filler = 'lorem ipsum dolor sit amet. '.repeat(120)
  const md = `# Rules\nintro\n## Billing\nRefunds need the owner. ${filler}\n## Colors\nUse blue. ${filler}\n## Deploys\nNever on Friday. ${filler}`
  const cut = excerpt('md', md, ['refunds'], 5000)
  expect(cut).toMatch(/Refunds need the owner/)
  expect(cut).not.toMatch(/Use blue/)
  expect(cut).not.toMatch(/Never on Friday/)
  expect(cut.length).toBeLessThanOrEqual(5200)
  const rows = Array.from({ length: 400 }, (_, i) => `${i},topic${i},${i === 250 ? 'refunds need the owner' : 'nothing here at all'}`)
  const csv = ['id,topic,rule', ...rows].join('\n')
  const got = excerpt('csv', csv, ['refunds'], 2000)
  expect(got.split('\n')[0]).toBe('id,topic,rule') // the header always comes along
  expect(got).toMatch(/250,topic250,refunds need the owner/)
  expect(got.split('\n').length).toBe(2)
})

test('the picking answer is read as JSON, or as bare numbers; out-of-range and repeats are dropped', () => {
  expect(parsePick('{"files":[{"n":2,"terms":["Billing","refund"]},{"n":9},{"n":2}]}', 3)).toEqual([{ i: 1, terms: ['billing', 'refund'] }])
  expect(parsePick('I would read 1 and 3.', 3)).toEqual([{ i: 0, terms: [] }, { i: 2, terms: [] }])
  expect(parsePick('{"files":[]}', 3)).toEqual([])
  expect(termsFrom('Please fix the refund button on the billing page')).toEqual(['refund', 'button', 'billing', 'page'])
})

test('suggested engineer follows the size of the knowledge base, and never suggests the costly models', () => {
  expect(suggestModel(0, 0).model).toBe('haiku')
  expect(suggestModel(12, 40_000).model).toBe('haiku')
  expect(suggestModel(12, 400_000).model).toBe('sonnet')
  expect(suggestModel(300, 50_000).model).toBe('sonnet')
})

const filler = 'lorem ipsum dolor sit amet. '.repeat(700) // ~19k chars: makes the base too big to send whole
const TREE: Record<string, Array<{ name: string; kind: 'file' | 'dir' | 'other'; size: number; mtimeMs: number; isLink: boolean }>> = {}
const FILES: Record<string, string> = {
  '/work/shop/CLAUDE.md': '# Shop rules\nBe kind.',
  '/work/shop/docs/rules.md': `# Rules\nintro\n## Billing\nRefunds need the owner. ${filler}\n## Colors\nUse blue. ${filler}`,
  '/work/shop/docs/kb.csv': ['id,topic,rule', '1,colors,use blue', '2,billing,refunds over 100 need a ticket', ...Array.from({ length: 600 }, (_, i) => `${i + 3},misc,nothing here at all ${i}`)].join('\n'),
  '/work/shop/node_modules/pkg/README.md': '# should never be listed',
  '/work/shop/src/app.ts': 'code',
}
for (const path of Object.keys(FILES)) {
  const parts = path.split('/').slice(1)
  for (let i = 1; i <= parts.length; i++) {
    const dir = '/' + parts.slice(0, i - 1).join('/')
    const name = parts[i - 1] as string
    const list = (TREE[dir === '/' ? '/' : dir] ??= [])
    if (!list.some(e => e.name === name)) list.push({ name, kind: i === parts.length ? 'file' : 'dir', size: i === parts.length ? (FILES[path] as string).length : 0, mtimeMs: 0, isLink: false })
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const kbSetup = (on: (event: any, hook: (...args: any[]) => unknown) => unknown, seen: { picks: number; systems: string[]; reads: string[] }, stored: Record<string, unknown>) => {
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('env.get', () => ({ value: '/home/me' }))
  on('session.cwd', () => ({ value: '/somewhere/else' }))
  on('clock.now', () => ({ value: 1_800_000_000_000 }))
  on('store.get', (_: unknown, e: { key: string }) => ({ value: stored[e.key] }))
  on('store.set', (_: unknown, e: { key: string; value: unknown }) => {
    stored[e.key] = e.value
    return { value: undefined }
  })
  on('fs.list', (_: unknown, e: { path?: string }) => {
    const list = TREE[String(e.path)]
    if (!list) throw new Error('ENOENT')
    return { value: list }
  })
  on('fs.stat', (_: unknown, e: { path: string }) => {
    if (TREE[e.path]) return { value: { kind: 'dir', size: 0, mtimeMs: 0, isLink: false, version: 1 } }
    const text = FILES[e.path]
    if (text === undefined) throw new Error('ENOENT')
    return { value: { kind: 'file', size: text.length, mtimeMs: 0, isLink: false, version: 1 } }
  })
  on('fs.exists', (_: unknown, e: { path: string }) => ({ value: FILES[e.path] !== undefined || TREE[e.path] !== undefined }))
  on('fs.read', (_: unknown, e: { path: string; options?: { offset?: number; length?: number } }) => {
    const text = FILES[e.path]
    if (text === undefined) throw new Error('ENOENT')
    const length = e.options?.length ?? text.length
    if (length > 5000) seen.reads.push(e.path) // a full read, not the scan's look at the top
    return { value: text.slice(e.options?.offset ?? 0, (e.options?.offset ?? 0) + length) }
  })
  on('model.complete', (_: unknown, e: { system?: unknown; prompt?: unknown }) => {
    const system = String(e.system)
    if (/choose which knowledge files/.test(system)) {
      seen.picks++
      const index = String(e.prompt)
      const n = (name: string) => Number(new RegExp(`(\\d+)\\. ${name}`).exec(index)?.[1])
      return { value: { isAnswered: true, text: JSON.stringify({ files: [{ n: n('docs/rules.md'), terms: ['refunds'] }, { n: n('docs/kb.csv'), terms: ['refunds'] }] }), usage: {} } as never }
    }
    seen.systems.push(system)
    return { value: { isAnswered: true, text: 'IMPROVED', usage: {} } as never }
  })
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('prompt.submit', (_: unknown, e: { text: string }) => ({ text: e.text }))
}

test('a chosen project is scanned (subfolders too), and a prompt gets only the sections and rows it needs', async ($, on) => {
  const seen = { picks: 0, systems: [] as string[], reads: [] as string[] }
  const stored: Record<string, unknown> = { settings: { kbProject: '/work/shop', usePlaybook: false, improveChat: true } }
  kbSetup(on, seen, stored)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await openSections($)

  expect((await $.prompt.submit({ text: 'fix the refunds flow' } as never)).text).toBe('IMPROVED')

  // The scan kept an index: subfolders are in, node_modules and code files are not.
  const key = Object.keys(stored).find(k => k.startsWith('kb:'))
  const index = stored[key as string] as { files: Array<{ p: string; h: string[] }> }
  expect(index.files.map(f => f.p).sort()).toEqual(['CLAUDE.md', 'docs/kb.csv', 'docs/rules.md'])
  expect(index.files.find(f => f.p === 'docs/rules.md')?.h).toEqual(['Rules', 'Billing', 'Colors'])

  // One picking call, then the rewrite, whose instructions hold the matching parts only.
  expect(seen.picks).toBe(1)
  const system = seen.systems[0] as string
  expect(system).toMatch(/PROJECT KNOWLEDGE/)
  expect(system).toMatch(/--- docs\/rules\.md ---/)
  expect(system).toMatch(/Refunds need the owner/)
  expect(system).not.toMatch(/Use blue\. lorem/)
  expect(system).toMatch(/2,billing,refunds over 100 need a ticket/)
  expect(system).not.toMatch(/1,colors,use blue/)
  expect(system).not.toMatch(/Be kind/) // CLAUDE.md was not picked and is not pinned
  expect([...new Set(seen.reads)].sort()).toEqual(['/work/shop/docs/kb.csv', '/work/shop/docs/rules.md'])

  // The panel says what was read, and how much of it.
  let ui = await $.ui.mount(PANE_AT(120))
  expect((await ui.find({ type: 'Text', text: /docs\/rules\.md · / }))?.text).toMatch(/of 39k/)
  expect(await ui.find({ type: 'Text', text: /shop: 3 files/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Suggested engineer: Haiku 5\.5/ })).toBeDefined()

  // "Never" a file: it is left out of the next prompt even if it would be picked. "Always": it goes even unpicked.
  await ui.press({ key: 'kb-skip-1' }) // the second file read: docs/kb.csv
  for (let i = 0; i < 200; i++) await Promise.resolve()
  await ui.unmount()
  await $.prompt.submit({ text: 'fix the refunds flow again' } as never)
  expect(seen.systems[1]).not.toMatch(/--- docs\/kb\.csv ---/)
  expect(seen.systems[1]).toMatch(/--- docs\/rules\.md ---/)
  ui = await $.ui.mount(PANE_AT(120))
  expect(await ui.find({ type: 'Text', text: /never: docs\/kb\.csv/ })).toBeDefined()
  await ui.unmount()
})

test('Chat text only reads no file and makes no picking call; the light edit never gets knowledge', async ($, on) => {
  const seen = { picks: 0, systems: [] as string[], reads: [] as string[] }
  const stored: Record<string, unknown> = { settings: { kbProject: 'none', usePlaybook: false, improveChat: true } }
  kbSetup(on, seen, stored)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await openSections($)
  await $.prompt.submit({ text: 'fix the refunds flow' } as never)
  expect(seen.picks).toBe(0)
  expect(seen.reads).toEqual([])
  expect(seen.systems[0]).not.toMatch(/PROJECT KNOWLEDGE/)
  expect(Object.keys(stored).some(k => k.startsWith('kb:'))).toBe(false)

  stored.settings = { kbProject: '/work/shop', usePlaybook: false }
  let ui = await $.ui.mount(PANE_AT(120))
  await ui.unmount()
})

test('Find my projects: folders Claude was used in and folders the main CLAUDE.md points to; a typed folder is added and chosen', async ($, on) => {
  const seen = { picks: 0, systems: [] as string[], reads: [] as string[] }
  const stored: Record<string, unknown> = { settings: { kbProject: 'auto', usePlaybook: false } }
  FILES['/home/me/.claude.json'] = JSON.stringify({ projects: { '/work/shop': {}, '/work/none': {}, '/Volumes/usb drive/jobs': {}, '/home/me': {}, '/work/shop/.claude/worktrees/x': {} } })
  // The main rules file points into a second project, by a file deep inside it.
  FILES['/home/me/.claude/CLAUDE.md'] = 'Blog rules live in `/work/blog/posts/style guide.md`. Also see ~/.claude/skills and /work/none/x.md.'
  FILES['/work/blog/CLAUDE.md'] = '# Blog'
  // A project on an external drive, whose rules file is not named CLAUDE.md.
  FILES['/Volumes/usb drive/jobs/START_HERE.md'] = '# Jobs'
  kbSetup(on, seen, stored)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await openSections($)
  let ui = await $.ui.mount(PANE_AT(120))
  await ui.press({ key: 'kb-find' })
  for (let i = 0; i < 400; i++) await Promise.resolve()
  await ui.unmount()
  expect(stored.kbProjects).toEqual([{ path: '/work/blog', name: 'blog' }, { path: '/Volumes/usb drive/jobs', name: 'jobs' }, { path: '/work/shop', name: 'shop' }])

  ui = await $.ui.mount(PANE_AT(120))
  await ui.input({ key: 'kb-add', text: 'not a path', kind: 'submit' })
  for (let i = 0; i < 300; i++) await Promise.resolve()
  await ui.unmount()
  expect((stored.settings as { kbProject: string }).kbProject).toBe('auto') // refused: nothing changed
  ui = await $.ui.mount(PANE_AT(120))
  expect(await ui.find({ type: 'Text', text: /Not added: "not a path" is not a folder/ })).toBeDefined()
  await ui.input({ key: 'kb-add', text: '/work/shop/docs/', kind: 'submit' })
  for (let i = 0; i < 600; i++) await Promise.resolve()
  await ui.unmount()
  expect((stored.settings as { kbProject: string }).kbProject).toBe('/work/shop/docs')
  expect((stored.kbProjects as Array<{ name: string }>).map(p => p.name)).toEqual(['blog', 'docs', 'jobs', 'shop'])
  ui = await $.ui.mount(PANE_AT(120))
  expect(await ui.find({ type: 'Text', text: /docs: 3 files/ })).toBeDefined() // its two files and the main CLAUDE.md
  await ui.unmount()
  delete FILES['/home/me/.claude.json']
  delete FILES['/home/me/.claude/CLAUDE.md']
  delete FILES['/Volumes/usb drive/jobs/START_HERE.md']
  delete FILES['/work/blog/CLAUDE.md']
})

test('Find my projects and Add a folder are there even while Knowledge is on Chat text only', async ($, on) => {
  on('store.get', () => ({ value: undefined }))
  await openSections($)
  const ui = await $.ui.mount(PANE_AT(70))
  expect(await ui.find({ key: 'kb-find' })).toBeDefined()
  expect(await ui.find({ key: 'kb-add' })).toBeDefined()
  expect(await ui.find({ key: 'sel-project' })).toBeDefined()
  expect(await ui.find({ key: 'kb-scan' })).toBeUndefined() // nothing to scan while Knowledge is off
  // The add button with an empty box says what to do instead of doing nothing.
  await ui.input({ key: 'kb-add', text: '', kind: 'submit' })
  for (let i = 0; i < 100; i++) await Promise.resolve()
  await ui.unmount()
  const again = await $.ui.mount(PANE_AT(70))
  expect(await again.find({ type: 'Text', text: /Type the folder's full path/ })).toBeDefined()
  await again.unmount()
  return
  await ui.unmount()
})

test('paths named in a rules file: backticks keep spaces, ~ is home, the mod\'s own folders and short paths are left out', () => {
  expect(pathsIn('Use `~/Documents/Shop App/CLAUDE.md`, see /work/blog/posts. Not `~/.claude/skills`, not /tmp, not `npm run build`, never `~/Documents/Credentials-Registry/keys.csv`.', '/home/me')).toEqual([
    '/home/me/Documents/Shop App/CLAUDE.md',
    '/work/blog/posts',
  ])
})

test('"list my requests" adds one line to what the person sends, from the chat or the panel, and to nothing automatic', async ($, on) => {
  const seen = { calls: 0, systems: [] as string[] }
  const sent: string[] = []
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('store.get', (_, e) => ((e as { key?: string }).key === 'settings' ? { value: { listRequests: true } } : { value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('model.complete', () => {
    seen.calls++
    return { value: { isAnswered: true, text: 'IMPROVED', usage: {} } as never }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_: unknown, e: { text: string }) => {
    sent.push(e.text)
    return { text: e.text }
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await openSections($)
  const typed = (await $.prompt.submit({ text: 'fix the login button' } as never)).text
  expect(typed).toMatch(/^fix the login button\n\n\(After your answer, list every request/)
  expect(typed).toMatch(/list or a table/)
  // Automatic messages are left alone.
  for (const [text, kind] of [['<task-notification>done</task-notification>', 'unclassified'], ['run the task', 'scheduled-trigger'], ['from another mod', 'plugin']] as const) {
    expect((await $.prompt.submit({ text, origin: { kind } } as never)).text).toBe(text)
  }
  // Sent from the panel's box: the line is added once.
  sent.length = 0
  const ui = await $.ui.mount(PANE_AT(70))
  await ui.input({ key: 'improved', text: 'ship it', kind: 'submit' })
  for (let i = 0; i < 300; i++) await Promise.resolve()
  await ui.unmount()
  const last = sent[sent.length - 1] as string
  expect(last).toMatch(/^ship it\n\n\(After your answer, list every request/)
  expect(last.split('list every request').length).toBe(2)
  expect(seen.calls).toBe(0) // no model call: it is only a line of text
})

test('"work in parallel" adds its own line once, before the status line, and to nothing automatic', async ($, on) => {
  const sent: string[] = []
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('store.get', (_, e) => ((e as { key?: string }).key === 'settings' ? { value: { parallel: true, listRequests: true } } : { value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_: unknown, e: { text: string }) => {
    sent.push(e.text)
    return { text: e.text }
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await openSections($)
  const typed = (await $.prompt.submit({ text: 'rebuild the three pages' } as never)).text
  expect(typed).toMatch(/^rebuild the three pages\n\n\(Where parts of this are independent, do them in parallel/)
  expect(typed).toMatch(/no two touch the same thing[\s\S]*list every request/)
  expect((await $.prompt.submit({ text: 'run the task', origin: { kind: 'scheduled-trigger' } } as never)).text).toBe('run the task')
  sent.length = 0
  let ui = await $.ui.mount(PANE_AT(70))
  expect(await ui.find({ type: 'Text', text: /work in parallel, no collisions/ })).toBeDefined()
  await ui.input({ key: 'improved', text: 'ship it', kind: 'submit' })
  for (let i = 0; i < 300; i++) await Promise.resolve()
  await ui.unmount()
  const last = sent[sent.length - 1] as string
  expect(last.split('do them in parallel').length).toBe(2)
})

test('off by default: nothing is added to a message', async ($, on) => {
  const seen = { calls: 0, systems: [] as string[] }
  chatSetup(on, () => undefined, seen)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await openSections($)
  expect((await $.prompt.submit({ text: 'fix the login button' } as never)).text).toBe('fix the login button')
})

test('names that say "secrets" are never knowledge', () => {
  for (const n of ['Credentials-Registry', 'api_keys.csv', 'passwords.md', '.env.local', 'secrets', 'tokens.csv']) expect(looksSecret(n)).toBe(true)
  for (const n of ['docs', 'rules.md', 'keyword-research.csv', 'monkeys.md']) expect(looksSecret(n)).toBe(false)
})

test('Settings has three sections, all closed at first; each opens on its own and holds only its kind of control', async ($, on) => {
  let stored: Record<string, unknown> | undefined
  on('store.get', (_, e) => ((e as { key?: string }).key === 'settings' ? { value: stored } : { value: undefined }))
  on('store.set', (_, e) => {
    const x = e as { key?: string; value?: Record<string, unknown> }
    if (x.key === 'settings') stored = x.value
    return { value: undefined }
  })
  const dropdowns = ['sel-model', 'sel-effort', 'sel-kb', 'sel-quiet']
  const checks = ['chk-chat', 'chk-playbook', 'chk-autoclose', 'chk-decide', 'chk-list', 'chk-parallel', 'chk-audit', 'chk-auto']
  const projects = ['sel-project', 'kb-find', 'kb-add']
  let ui = await $.ui.mount(PANE_AT(70))
  for (const k of ['sec-options', 'sec-checks', 'sec-projects']) expect((await ui.find({ key: k }))?.text).toMatch(/▸/)
  for (const k of [...dropdowns, ...checks, ...projects]) expect(await ui.find({ key: k })).toBeUndefined()
  expect(await ui.find({ key: 'improved' })).toBeDefined() // the prompt box is not part of Settings

  await ui.press({ key: 'sec-checks' })
  for (let i = 0; i < 60; i++) await Promise.resolve()
  await ui.unmount()
  expect(stored?.secChecks).toBe(true) // kept as the person left it
  ui = await $.ui.mount(PANE_AT(70))
  expect((await ui.find({ key: 'sec-checks' }))?.text).toMatch(/▾/)
  for (const k of checks) expect(await ui.find({ key: k })).toBeDefined()
  for (const k of [...dropdowns, ...projects]) expect(await ui.find({ key: k })).toBeUndefined()

  await ui.press({ key: 'sec-options' })
  await ui.press({ key: 'sec-projects' })
  for (let i = 0; i < 60; i++) await Promise.resolve()
  await ui.unmount()
  ui = await $.ui.mount(PANE_AT(70))
  for (const k of [...dropdowns, ...checks, ...projects]) expect(await ui.find({ key: k })).toBeDefined()
  await ui.press({ key: 'sec-checks' })
  for (let i = 0; i < 60; i++) await Promise.resolve()
  await ui.unmount()
  ui = await $.ui.mount(PANE_AT(70))
  for (const k of checks) expect(await ui.find({ key: k })).toBeUndefined()
  await ui.unmount()
})

test('agents at work: a counter in the header and a list that opens, with workflow agents counted from start to end', async ($, on) => {
  let listed: unknown[] = []
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('clock.now', () => ({ value: 1_800_000_000_000 }))
  on('agent.list', () => ({ value: listed as never }))
  on('agent.spawn', () => ({ model: 'sonnet', agentId: 'wf-1' }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.start', (_, e) => e as never)
  on('turn.complete', (_, e) => ({ ...(e as object), text: '' }) as never)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const settle = async () => {
    for (let i = 0; i < 200; i++) await Promise.resolve()
  }

  let ui = await $.ui.mount(PANE_AT(120))
  expect(await ui.find({ type: 'Text', text: /^0 active · 0 workflows$/ })).toBeDefined()
  expect((await ui.find({ key: 'sec-agents' }))?.text).toMatch(/▸ Agents working \(0\)/)
  await ui.unmount()

  // Two subagents running, one finished; then a workflow starts an agent of its own.
  listed = [
    { id: 'a1', description: 'Find the login files', type: 'file-finder', taskStatus: 'running' },
    { id: 'a2', name: 'reviewer', description: 'Review the diff', type: 'general-purpose', taskStatus: 'pending' },
    { id: 'a3', description: 'Old work', type: 'Explore', taskStatus: 'completed' },
  ]
  await $.agent.spawn({ tool_use_id: 't1', prompt: 'p', description: 'Build the settings page', subagentType: 'general-purpose', workflow: { runId: 'wf_abc123', agentIndex: 1 } } as never)
  await settle()
  ui = await $.ui.mount(PANE_AT(120))
  expect(await ui.find({ type: 'Text', text: /^3 active · 1 workflow$/ })).toBeDefined()
  await ui.press({ key: 'sec-agents' })
  await settle()
  await ui.unmount()
  ui = await $.ui.mount(PANE_AT(120))
  expect((await ui.find({ key: 'sec-agents' }))?.text).toMatch(/▾ Agents working \(3\)/)
  expect(await ui.find({ type: 'Text', text: /Find the login files/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /reviewer/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Build the settings page/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Old work/ })).toBeUndefined() // finished agents are not listed
  await ui.unmount()

  // The workflow's agent ends its turn; the subagents finish.
  listed = []
  await $.turn.complete({ agentId: 'wf-1', answer: 'done', reason: 'answer', turnId: 't9', durationMs: 1, isAborted: false } as never)
  await settle()
  ui = await $.ui.mount(PANE_AT(120))
  expect(await ui.find({ type: 'Text', text: /^0 active · 0 workflows$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /No agent is working right now/ })).toBeDefined()
  await ui.unmount()
})

test('answer, propose & decide: on by default, the buttons see the agent\'s last reply and may decide; never the light edit; off, a plain rewrite', async ($, on) => {
  const calls: Array<{ system: string; prompt: string }> = []
  const submitted: string[] = []
  let stored: Record<string, unknown> | undefined
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('store.get', (_, e) => ((e as { key?: string }).key === 'settings' ? { value: stored } : { value: undefined }))
  on('store.set', (_, e) => {
    const x = e as { key?: string; value?: Record<string, unknown> }
    if (x.key === 'settings') stored = x.value
    return { value: undefined }
  })
  on('model.complete', (_, e) => {
    calls.push({ system: String((e as { system?: unknown }).system), prompt: String((e as { prompt?: unknown }).prompt) })
    return { value: { isAnswered: true, text: 'DRAFT', usage: {} } as never }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => {
    submitted.push(e.text)
    return { text: e.text }
  })
  on('turn.complete', (_, e) => ({ ...(e as object), text: '' }) as never)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await openSections($)
  const press = async (key: string, typed?: string) => {
    if (typed !== undefined) {
      const u0 = await $.ui.mount(PANE_AT(70))
      const box = (await u0.find({ key: 'improved' })) ? 'improved' : undefined
      if (box) await u0.input({ key: box, text: typed, kind: 'change' })
      await u0.unmount()
    }
    const u1 = await $.ui.mount(PANE_AT(70))
    await u1.press({ key })
    for (let i = 0; i < 300; i++) await Promise.resolve()
    await u1.unmount()
  }

  // Before Claude has said anything there is nothing to answer: a plain rewrite.
  await press('improve', 'add a dark mode')
  expect(calls[0]?.system).not.toMatch(/BEYOND REWRITING/)
  await press('discard')

  await $.turn.complete({ answer: 'Should I use Postgres or SQLite? Also, may I delete the old table?', reason: 'answer', turnId: 't1', durationMs: 1, isAborted: false } as never)

  // Now the button gets the agent's questions and the rules for deciding.
  await press('improve')
  const c = calls[calls.length - 1] as { system: string; prompt: string }
  expect(c.system).toMatch(/BEYOND REWRITING/)
  expect(c.system).toMatch(/NEVER decide what only the user can/)
  expect(c.system).toMatch(/money values included/) // editable numbers are decided, real spending is not
  expect(c.system).toMatch(/actually spending or moving real money/)
  expect(c.prompt).toMatch(/USER MESSAGE:\n\(empty\)/) // nothing typed: it drafts the reply
  expect(c.prompt).toMatch(/Should I use Postgres or SQLite\?/)
  expect(submitted).toEqual([]) // shown for review, not sent
  let ui = await $.ui.mount(PANE_AT(70))
  expect(((await ui.find({ key: 'improved-1' }))?.props as { value?: string } | undefined)?.value ?? ((await ui.find({ key: 'improved' }))?.props as { value?: string }).value).toBe('DRAFT')
  await ui.unmount()

  // Turned off: the same press is the plain rewrite again, and needs text.
  await press('discard')
  await press('chk-decide')
  expect(stored?.decide).toBe(false)
  const before = calls.length
  await press('improve')
  expect(calls.length).toBe(before) // empty box, nothing to do
  ui = await $.ui.mount(PANE_AT(70))
  expect(await ui.find({ type: 'Text', text: /Nothing to improve/ })).toBeDefined()
  await ui.unmount()
})

test('audit guard: refuses file changes, lets reads through', () => {
  for (const t of ['Write', 'Edit', 'NotebookEdit']) expect(auditBlocks(t, {})).toBeDefined()
  for (const c of ['rm -rf x', 'mv a b', 'echo hi > f.txt', 'sed -i s/a/b/ f', 'git commit -m x', 'npm install', 'ls && touch y', 'cat a >> b'])
    expect(auditBlocks('Bash', { command: c })).toBeDefined()
  for (const c of ['ls -la', 'grep -rn foo .', 'cat a.csv | head', 'git status', 'git log --oneline', 'git diff', 'npm test', 'node x.js 2>&1', 'find . -name x > /dev/null'])
    expect(auditBlocks('Bash', { command: c })).toBeUndefined()
  for (const t of ['Read', 'Grep', 'Glob']) expect(auditBlocks(t, {})).toBeUndefined()
})

test('mode lines: off adds nothing, on adds each once', () => {
  expect(withModeLines({ auditMode: false, autoMode: false }, 'x')).toBe('x')
  const both = withModeLines({ auditMode: true, autoMode: true }, 'x')
  expect(both).toBe(`x\n\n${AUDIT}\n\n${AUTO}`)
  expect(withModeLines({ auditMode: true, autoMode: true }, both)).toBe(both)
})

test('audit mode on: Write is refused end to end, persisted setting survives a new session, off passes', async ($, on) => {
  let stored: Record<string, unknown> | undefined = { auditMode: true, autoMode: true }
  on('store.get', (_, e) => ((e as { key?: string }).key === 'settings' ? { value: stored } : { value: undefined }))
  on('store.set', (_, e) => {
    const x = e as { key?: string; value?: Record<string, unknown> }
    if (x.key === 'settings') stored = x.value
    return { value: undefined }
  })
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_: unknown, e: { text: string }) => ({ text: e.text }))
  on('tool.call', () => ({ result: 'ok' }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const typed = (await $.prompt.submit({ text: 'review the app' } as never)).text
  expect(typed).toContain('Audit mode is on')
  expect(typed).toContain('Automode is on')
  expect((await $.prompt.submit({ text: 'tick', origin: { kind: 'scheduled-trigger' } } as never)).text).toBe('tick')
  const w = await $.tool.call({ tool: 'Write', input: { file_path: '/a', content: 'x' } } as never)
  expect((w as { deny?: string }).deny).toMatch(/Audit mode is on/)
  const b = await $.tool.call({ tool: 'Bash', command: 'rm -rf build' } as never)
  expect((b as { deny?: string }).deny).toMatch(/shell command/)
  const r = await $.tool.call({ tool: 'Read', input: { file_path: '/a' } } as never)
  expect((r as { deny?: string }).deny).toBeUndefined()
  // Toggle audit off from the panel: Write passes again and the change is stored.
  await openSections($)
  const ui = await $.ui.mount(PANE_AT(70))
  expect(await ui.find({ type: 'Text', text: /Enable Project Audit & Security Review/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /without modifying files/ })).toBeUndefined() // no text under the checkboxes
  await ui.press({ key: 'chk-audit-btn' })
  for (let i = 0; i < 60; i++) await Promise.resolve()
  await ui.unmount()
  expect(stored?.auditMode).toBe(false)
  expect(stored?.autoMode).toBe(true)
  const w2 = await $.tool.call({ tool: 'Write', input: { file_path: '/a', content: 'x' } } as never)
  expect((w2 as { deny?: string }).deny).toBeUndefined()
})

test('autopilot runs only for the main session, on a real answer, while a mode is on, not done, under the cap', () => {
  const base = { autoMode: true, auditMode: false, isMain: true, reason: 'answer', answer: 'did X. Should I do Y?', done: false, rounds: 0, busy: false }
  expect(autoShouldRun(base)).toBe(true)
  expect(autoShouldRun({ ...base, autoMode: false, auditMode: true })).toBe(true)
  expect(autoShouldRun({ ...base, autoMode: false })).toBe(false)
  expect(autoShouldRun({ ...base, isMain: false })).toBe(false)
  expect(autoShouldRun({ ...base, reason: 'interrupt' })).toBe(false)
  expect(autoShouldRun({ ...base, answer: '  ' })).toBe(false)
  expect(autoShouldRun({ ...base, done: true })).toBe(false)
  expect(autoShouldRun({ ...base, rounds: AUTO_MAX_ROUNDS })).toBe(false)
  expect(autoShouldRun({ ...base, busy: true })).toBe(false)
})

test('autopilot: after Claude answers, the mod sends the next message itself; ALL DONE stops it', async ($, on) => {
  const sent: string[] = []
  let reply = 'Decision: use option B (smaller). Now add the tests.'
  on('store.get', (_, e) => ((e as { key?: string }).key === 'settings' ? { value: { autoMode: true } } : { value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('model.complete', () => ({ value: { isAnswered: true, text: reply } }) as never)
  on('clock.every', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('turn.complete', () => ({ text: '' }))
  on('prompt.submit', (_: unknown, e: { text: string }) => {
    sent.push(e.text)
    return { text: e.text }
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'build the login page' } as never)
  sent.length = 0
  await $.turn.complete({ reason: 'answer', answer: 'Built it. Option A or B?' } as never)
  for (let i = 0; i < 300; i++) await Promise.resolve()
  expect(sent.length).toBe(1)
  expect(sent[0]).toMatch(/^\[Sent automatically by Senior Prompt Engineer \(Automode\), round 1\//)
  expect(sent[0]).toContain('Decision: use option B')
  reply = 'ALL DONE'
  await $.turn.complete({ reason: 'answer', answer: 'Tests added and passing.' } as never)
  for (let i = 0; i < 300; i++) await Promise.resolve()
  expect(sent.length).toBe(1)
  await $.turn.complete({ reason: 'answer', answer: 'anything' } as never)
  for (let i = 0; i < 300; i++) await Promise.resolve()
  expect(sent.length).toBe(1) // stays stopped until the person types again
})

test('a done title stops autopilot', async ($, on) => {
  const sent: string[] = []
  on('store.get', (_, e) => ((e as { key?: string }).key === 'settings' ? { value: { autoMode: true } } : { value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('model.complete', () => ({ value: { isAnswered: true, text: 'next step' } }) as never)
  on('turn.complete', () => ({ text: '' }))
  on('tool.call', () => ({ result: 'ok' }))
  on('prompt.submit', (_: unknown, e: { text: string }) => {
    sent.push(e.text)
    return { text: e.text }
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'do the thing' } as never)
  await $.tool.call({ tool: 'mcp__ccd_session_mgmt__set_session_title', title: '\u2705 done thing' } as never)
  sent.length = 0
  await $.turn.complete({ reason: 'answer', answer: 'Finished.' } as never)
  for (let i = 0; i < 300; i++) await Promise.resolve()
  expect(sent.length).toBe(0)
})

test('autopilot holds back on its own criteria (cases from the 2026-12-03 loop)', () => {
  const ok = { mark: '', handoff: false, agentsRunning: 0, contextPct: 20, answer: 'Built the page. Option A or B?' }
  expect(autoHold(ok)).toBeUndefined()
  expect(autoHold({ ...ok, mark: '\ud83d\udd04' })).toBeUndefined()
  expect(autoHold({ ...ok, mark: '\u2705' })).toMatch(/done/)
  expect(autoHold({ ...ok, mark: '\u23f3' })).toMatch(/paused/)
  expect(autoHold({ ...ok, handoff: true })).toMatch(/handed off/)
  expect(autoHold({ ...ok, contextPct: 50 })).toMatch(/50%/)
  expect(autoHold({ ...ok, agentsRunning: 4 })).toMatch(/agents are still working/)
  for (const a of ['Four lanes are still running; I will merge each as it reports.', 'Waiting for the lanes to finish.', 'Here is the resume prompt for the next session.', 'I closed this session at 50%.'])
    expect(autoHold({ ...ok, answer: a })).toBeDefined()
})

// The fake session for the end-to-end autopilot checks below.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const autoSetup = (on: any, sent: string[], reply: () => string) => {
  on('store.get', (_: unknown, e: { key?: string }) => (e.key === 'settings' ? { value: { autoMode: true } } : { value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('model.complete', () => ({ value: { isAnswered: true, text: reply() } }) as never)
  on('turn.complete', () => ({ text: '' }))
  on('tool.call', () => ({ result: 'ok' }))
  on('prompt.submit', (_: unknown, e: { text: string }) => {
    sent.push(e.text)
    return { text: e.text }
  })
}
const settle = async () => {
  for (let i = 0; i < 300; i++) await Promise.resolve()
}

test('after a handoff (new session started), autopilot sends nothing more', async ($, on) => {
  const sent: string[] = []
  autoSetup(on, sent, () => 'Continue now in this same session.')
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'fix the tables' } as never)
  await $.tool.call({ tool: 'mcp__ccd_session__start_session', title: 'B2' } as never)
  sent.length = 0
  await $.turn.complete({ reason: 'answer', answer: 'Opened B2 to continue.' } as never)
  await settle()
  expect(sent.length).toBe(0)
  // The person types again: autopilot works for the new goal.
  await $.prompt.submit({ text: 'now do the next part' } as never)
  sent.length = 0
  await $.turn.complete({ reason: 'answer', answer: 'Done part one. Should I add tests?' } as never)
  await settle()
  expect(sent.length).toBe(1)
})

test('a paused title, NO FOLLOW-UP, and a repeated message each stop the follow-up', async ($, on) => {
  const sent: string[] = []
  let reply = 'Add the tests now.'
  autoSetup(on, sent, () => reply)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'build it' } as never)
  sent.length = 0
  await $.turn.complete({ reason: 'answer', answer: 'Built. Tests?' } as never)
  await settle()
  expect(sent.length).toBe(1)
  await $.turn.complete({ reason: 'answer', answer: 'Hmm, tests?' } as never)
  await settle()
  expect(sent.length).toBe(1) // same message again: not sent
  reply = 'NO FOLLOW-UP'
  await $.turn.complete({ reason: 'answer', answer: 'Tests added.' } as never)
  await settle()
  expect(sent.length).toBe(1)
  reply = 'Something new to do.'
  await $.tool.call({ tool: 'mcp__ccd_session_mgmt__set_session_title', title: '\u23f3 paused' } as never)
  await $.turn.complete({ reason: 'answer', answer: 'Paused for review.' } as never)
  await settle()
  expect(sent.length).toBe(1)
})

test('stop words with lines after them are never sent as a message', async ($, on) => {
  const sent: string[] = []
  let reply = 'ALL DONE\n\nNeeds your call:\n- Restart Claude.'
  autoSetup(on, sent, () => reply)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'ship it' } as never)
  sent.length = 0
  await $.turn.complete({ reason: 'answer', answer: 'Shipped and verified.' } as never)
  await settle()
  expect(sent.length).toBe(0)
  await $.prompt.submit({ text: 'next thing' } as never)
  sent.length = 0
  reply = 'NO FOLLOW-UP (waiting on lanes)'
  await $.turn.complete({ reason: 'answer', answer: 'Started it.' } as never)
  await settle()
  expect(sent.length).toBe(0)
})
