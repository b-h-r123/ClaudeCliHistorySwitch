import { expect, test } from 'claude-code/testing'

import type { SessionEntry } from '../types'
import {
  ACTION_ALL,
  ACTION_FILTER,
  ACTION_REFRESH,
  buildPaneView,
  buildSelectOptions,
  formatHeadlessSummary,
} from './view'

function makeEntry(overrides: Partial<SessionEntry> & { id: string }): SessionEntry {
  return {
    path: `D:\\work\\p\\${overrides.id}.jsonl`,
    cwd: 'D:\\work',
    project: 'work',
    title: '标题',
    isCommandOnly: false,
    lastUser: '',
    lastActivity: 1000,
    mtimeMs: 1000,
    sizeBytes: 10,
    ...overrides,
  }
}

test('buildPaneView renders rows, detail, and the in-place hint', () => {
  const entry = makeEntry({
    id: 'a',
    cwd: 'D:\\work',
    title: '测试会话',
    lastUser: '最后问题',
    lastActivity: 1000,
  })

  const view = buildPaneView({
    entries: [entry],
    query: '',
    showCommandOnly: false,
    currentId: 'a',
    focusedId: 'a',
    currentTranscriptPath: 'D:\\work\\p\\cur.jsonl',
    platform: 'windows',
    columns: 80,
    nowMs: 1000,
  })

  expect(view.header).toBe('共 1 个会话 · 1 个项目')
  expect(view.rows[0]?.label).toContain('测试会话')
  expect(view.rows[0]?.isCurrent).toBe(true)
  expect(view.detail[1]).toContain('a')
  expect(view.detail[3]).toBe('Enter 原地切换')
})

test('a focused entry from another project says new window', () => {
  const entry = makeEntry({
    id: 'b',
    path: 'C:\\other\\p\\b.jsonl',
    cwd: 'C:\\other',
    project: 'other',
    title: '别的项目',
  })

  const view = buildPaneView({
    entries: [entry],
    query: '',
    showCommandOnly: false,
    currentId: 'a',
    focusedId: 'b',
    currentTranscriptPath: 'D:\\work\\p\\cur.jsonl',
    platform: 'windows',
    columns: 40,
    nowMs: 1000,
  })

  expect(view.detail[3]).toBe('Enter 新窗口打开')
})

test('the focused id falls back to the first visible row', () => {
  const older = makeEntry({ id: 'a', lastActivity: 1000 })
  const newer = makeEntry({ id: 'b', lastActivity: 2000 })

  const view = buildPaneView({
    entries: [older, newer],
    query: '',
    showCommandOnly: false,
    currentId: 'a',
    focusedId: 'missing',
    currentTranscriptPath: 'D:\\work\\p\\cur.jsonl',
    platform: 'windows',
    columns: 80,
    nowMs: 2000,
  })

  expect(view.detail[1]).toContain('b')
})

test('buildSelectOptions puts the actions first and keeps session values', () => {
  const row = {
    key: 's:a',
    id: 'a',
    isCurrent: false,
    isCommandOnly: false,
    label: 'A 会话',
  }

  expect(buildSelectOptions([row], false)).toEqual([
    { value: ACTION_REFRESH, label: '↻ 刷新' },
    { value: ACTION_ALL, label: '◐ 显示空会话' },
    { value: ACTION_FILTER, label: '⌕ 筛选…' },
    { value: 'a', label: 'A 会话' },
  ])
  expect(buildSelectOptions([], true)[1]?.label).toBe('◐ 隐藏空会话')
})

test('formatHeadlessSummary lists the newest sessions', () => {
  const entries = [
    makeEntry({ id: 'a', title: '第一', lastActivity: 1000 }),
    makeEntry({ id: 'b', title: '第二', lastActivity: 2000 }),
  ]

  const text = formatHeadlessSummary(entries, 2)

  expect(text).toContain('共 2 个会话 · 2 个项目')
  expect(text).toContain('第一')
  expect(text).toContain('第二')
})
