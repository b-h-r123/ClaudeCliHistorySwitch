import { expect, test } from 'claude-code/testing'

import {
  buildEntry,
  displayWidth,
  formatStamp,
  isSameProject,
  parseHead,
  parseHistory,
  parseTail,
  projectName,
  truncateCells,
  visibleSessions,
} from './sessions'

test('parseHead takes the first real prompt, cwd, and normalizes whitespace', () => {
  const text = [
    JSON.stringify({ type: 'mode', sessionId: 'x' }),
    JSON.stringify({
      type: 'user',
      isMeta: true,
      cwd: 'C:\\p',
      message: { role: 'user', content: '<local-command-caveat>x' },
    }),
    JSON.stringify({
      type: 'user',
      cwd: 'C:\\p',
      message: { role: 'user', content: '  第一行\n\n 第二行  ' },
    }),
  ].join('\n')

  expect(parseHead(text)).toEqual({
    cwd: 'C:\\p',
    title: '第一行 第二行',
    hasRealPrompt: true,
  })
})

test('parseHead reads text blocks and prefers a summary', () => {
  const text = [
    JSON.stringify({ type: 'summary', summary: '摘要标题' }),
    JSON.stringify({
      type: 'user',
      message: { role: 'user', content: [{ type: 'text', text: '正文' }] },
    }),
  ].join('\n')

  expect(parseHead(text)).toEqual({
    cwd: undefined,
    title: '摘要标题',
    hasRealPrompt: true,
  })
})

test('parseHead marks command-only sessions', () => {
  const text = JSON.stringify({
    type: 'user',
    message: { role: 'user', content: '<command-name>/exit</command-name>' },
  })

  expect(parseHead(text)).toEqual({
    cwd: undefined,
    title: undefined,
    hasRealPrompt: false,
  })
})

test('parseTail ignores a cut last line', () => {
  const text = [
    JSON.stringify({
      type: 'user',
      timestamp: '2026-11-28T02:00:00.000Z',
      message: { role: 'user', content: '最后一个问题' },
    }),
    '{"type":"assistant","timestamp":"2026-11-28T03:00:00.000Z"',
  ].join('\n')

  expect(parseTail(text)).toEqual({
    lastActivity: Date.parse('2026-11-28T02:00:00.000Z'),
    lastUser: '最后一个问题',
  })
})

test('parseHistory keeps first/last non-command prompts per session', () => {
  const text = [
    JSON.stringify({ sessionId: 'a', display: '/model x' }),
    JSON.stringify({ sessionId: 'a', display: '第一问' }),
    JSON.stringify({ sessionId: 'a', display: '第二问' }),
  ].join('\n')

  expect(parseHistory(text).get('a')).toEqual({
    firstAny: '/model x',
    firstNonCommand: '第一问',
    lastNonCommand: '第二问',
  })
})

test('buildEntry falls back through head, history, and empty', () => {
  const base = { id: 'a', path: 'C:\\p\\a.jsonl', mtimeMs: 1000, sizeBytes: 10 }

  expect(
    buildEntry({
      ...base,
      head: { cwd: 'D:\\work', hasRealPrompt: true, title: '头' },
      tail: {},
    }).title,
  ).toBe('头')

  expect(
    buildEntry({
      ...base,
      head: { cwd: 'D:\\work', hasRealPrompt: false },
      tail: {},
      history: { firstNonCommand: '历史' },
    }).title,
  ).toBe('历史')

  const empty = buildEntry({
    ...base,
    head: { cwd: 'D:\\work', hasRealPrompt: false },
    tail: {},
  })
  expect(empty.title).toBe('（空会话）')
  expect(empty.isCommandOnly).toBe(true)
  expect(empty.project).toBe('work')
})

test('buildEntry prefers tail lastUser, then history lastNonCommand', () => {
  const base = {
    id: 'a',
    path: 'p',
    mtimeMs: 1,
    sizeBytes: 1,
    head: { cwd: '', hasRealPrompt: true },
  }

  expect(
    buildEntry({ ...base, tail: { lastUser: '尾' }, history: { lastNonCommand: '史' } })
      .lastUser,
  ).toBe('尾')
  expect(
    buildEntry({ ...base, tail: {}, history: { lastNonCommand: '史' } }).lastUser,
  ).toBe('史')
  expect(buildEntry({ ...base, tail: {} }).lastUser).toBe('')
})

test('visibleSessions sorts, filters with AND terms, hides command-only', () => {
  const make = (
    id: string,
    title: string,
    cwd: string,
    isCommandOnly: boolean,
    lastActivity: number,
  ) => ({
    id,
    path: `${cwd}\\${id}.jsonl`,
    cwd,
    project: projectName(cwd),
    title,
    isCommandOnly,
    lastUser: '',
    lastActivity,
    mtimeMs: lastActivity,
    sizeBytes: 1,
  })
  const list = [
    make('a', '部署脚本', 'D:\\ops', false, 10),
    make('b', '部署 文档', 'D:\\docs', false, 30),
    make('c', '/exit', 'D:\\ops', true, 20),
  ]

  expect(
    visibleSessions(list, { query: '部署', showCommandOnly: false }).map(e => e.id),
  ).toEqual(['b', 'a'])
  expect(
    visibleSessions(list, { query: '部署 ops', showCommandOnly: false }).map(e => e.id),
  ).toEqual(['a'])
  expect(
    visibleSessions(list, { query: '', showCommandOnly: true }).map(e => e.id),
  ).toEqual(['b', 'c', 'a'])
})

test('isSameProject compares parent directories', () => {
  expect(isSameProject('C:\\x\\p\\a.jsonl', 'C:\\x\\p\\b.jsonl', true)).toBe(true)
  expect(isSameProject('C:\\x\\P\\a.jsonl', 'C:\\x\\p\\b.jsonl', true)).toBe(true)
  expect(isSameProject('C:\\x\\q\\a.jsonl', 'C:\\x\\p\\b.jsonl', true)).toBe(false)
  expect(isSameProject('', 'C:\\x\\p\\b.jsonl', true)).toBe(false)
})

test('truncation counts CJK as two cells', () => {
  expect(displayWidth('中文ab')).toBe(6)
  expect(truncateCells('一二三四', 5)).toBe('一二…')
  expect(truncateCells('abcdef', 4)).toBe('abc…')
  expect(truncateCells('ab', 4)).toBe('ab')
})

test('formatStamp switches between relative and absolute', () => {
  const now = Date.parse('2026-11-28T12:00:00.000Z')

  expect(formatStamp(now - 30_000, now)).toBe('刚刚')
  expect(formatStamp(now - 5 * 60_000, now)).toBe('5 分钟前')
  expect(formatStamp(now - 3 * 3_600_000, now)).toBe('3 小时前')
  expect(formatStamp(now - 2 * 86_400_000, now)).toMatch(/^\d{2}-\d{2} \d{2}:\d{2}$/)
})
