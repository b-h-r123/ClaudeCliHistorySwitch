import { expect, test } from 'claude-code/testing'

const ENTRY = {
  id: 'a',
  path: 'D:\\work\\p\\a.jsonl',
  cwd: 'D:\\work',
  project: 'work',
  title: '测试会话',
  isCommandOnly: false,
  lastUser: '最后问题',
  lastActivity: 1000,
  mtimeMs: 1000,
  sizeBytes: 10,
}

const CONTEXT = {
  currentId: 'a',
  transcriptPath: 'D:\\work\\p\\a.jsonl',
  platform: 'windows',
}

const PANE = {
  plugin: 'session-history',
  component: 'Pane',
  requestId: 'history',
  surface: 'terminal',
  props: {
    title: '会话历史',
    isFocused: true,
    bodyColumns: 80,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

function seed(
  sessions: unknown,
  extras: Record<string, unknown> = {},
) {
  const seeded: Record<string, unknown> = {
    sessions: { shape: 'sessions-v1', value: sessions },
    context: { shape: 'context-v1', value: CONTEXT },
    filter: '',
    focusedId: 'a',
    isFilterFocused: false,
    isShowingAll: false,
    status: 'ready',
    message: '',
    ...extras,
  }

  return (_: unknown, e: { key: string }) => ({
    value: { value: seeded[e.key], version: 1 },
  })
}

test('the pane renders a session row and its detail', async ($, on) => {
  on('state.get', seed([ENTRY]))

  const ui = await $.ui.mount(PANE)

  expect((await ui.find({ type: 'Text', text: /测试会话/ }))?.text).toContain(
    '测试会话',
  )
  expect(
    (await ui.find({ type: 'Text', text: /Enter 原地切换/ }))?.text,
  ).toContain('Enter 原地切换')
  expect(await ui.find({ type: 'Text', text: /面板未聚焦/ })).toBeUndefined()

  await ui.unmount()
})

test('the pane says when it does not hold the keyboard', async ($, on) => {
  on('state.get', seed([ENTRY]))

  const ui = await $.ui.mount({
    ...PANE,
    props: { ...PANE.props, isFocused: false },
  })

  expect(
    (await ui.find({ type: 'Text', text: /面板未聚焦/ }))?.text,
  ).toContain('面板未聚焦')

  await ui.unmount()
})

test('an empty list says so', async ($, on) => {
  on('state.get', seed([]))

  const ui = await $.ui.mount(PANE)

  expect(
    (await ui.find({ type: 'Text', text: /没有找到会话/ }))?.text,
  ).toContain('没有找到会话')

  await ui.unmount()
})
