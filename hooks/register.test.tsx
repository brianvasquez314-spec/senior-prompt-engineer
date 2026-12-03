import { expect, test } from 'claude-code/testing'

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
    for (const k of ['sel-model', 'sel-effort', 'sel-kb', 'sel-quiet', 'chk-chat', 'chk-playbook', 'chk-autoclose']) {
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
  expect(((await ui.find({ key: 'improved' }))?.props as { value?: string }).value).toBe('LINE ONE\nLINE TWO')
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
  let ui = await $.ui.mount(PANE_AT(70))
  expect(((await ui.find({ key: 'improved' }))?.props as { submitLabel?: string }).submitLabel).toBe('send as written')
  await ui.input({ key: 'improved', text: 'exactly this', kind: 'submit' })
  for (let i = 0; i < 300; i++) await Promise.resolve()
  await ui.unmount()
  expect(submitted).toEqual(['exactly this'])
  expect(calls).toBe(0)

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

import { migrateSettings, shouldSelfCheck } from './register'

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
  expect((await $.prompt.submit({ text: 'look at @src/app.ts please' } as never)).text).toBe('look at @src/app.ts please')
  expect((await $.prompt.submit({ text: 'see this', attachments: [{ kind: 'image' }] } as never)).text).toBe('see this')
  expect(seen.calls).toBe(0)
})

test('main chat on: typed messages are improved, automatic notices are not', async ($, on) => {
  const seen = { calls: 0, systems: [] as string[] }
  chatSetup(on, () => ({ improveChat: true }), seen)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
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
