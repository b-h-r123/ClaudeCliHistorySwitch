import type { SessionEntry } from '../types'
import {
  displayWidth,
  formatStamp,
  isSameProject,
  truncateCells,
  visibleSessions,
} from './sessions'

export type PaneRow = {
  key: string
  id: string
  isCurrent: boolean
  isCommandOnly: boolean
  label: string
}

export type PaneView = {
  header: string
  rows: PaneRow[]
  detail: string[]
  total: number
  projectCount: number
}

export const ACTION_FILTER = 'act:filter'
export const ACTION_ALL = 'act:all'
export const ACTION_REFRESH = 'act:refresh'

export type SelectOptionView = { value: string; label: string }

export function buildSelectOptions(
  rows: readonly PaneRow[],
  isShowingAll: boolean,
): SelectOptionView[] {
  return [
    { value: ACTION_REFRESH, label: '↻ 刷新' },
    {
      value: ACTION_ALL,
      label: isShowingAll ? '◐ 隐藏空会话' : '◐ 显示空会话',
    },
    { value: ACTION_FILTER, label: '⌕ 筛选…' },
    ...rows.map(row => ({ value: row.id, label: row.label })),
  ]
}

export function buildPaneView(input: {
  entries: readonly SessionEntry[]
  query: string
  showCommandOnly: boolean
  currentId: string
  focusedId: string
  currentTranscriptPath: string
  platform: string
  columns: number
  nowMs: number
}): PaneView {
  const rowsSource = visibleSessions(input.entries, {
    query: input.query,
    showCommandOnly: input.showCommandOnly,
  })
  const projectCount = new Set(input.entries.map(entry => entry.cwd)).size
  const header = `共 ${rowsSource.length} 个会话 · ${projectCount} 个项目`

  const rows: PaneRow[] = rowsSource.map(entry => {
    const marker = entry.id === input.currentId ? '●' : ' '
    const time = formatStamp(entry.lastActivity, input.nowMs)
    const project = truncateCells(entry.project, 14)
    const prefix = `${marker} ${time} ${project} `
    const titleRoom = Math.max(8, input.columns - displayWidth(prefix))
    const label = truncateCells(
      `${prefix}${truncateCells(entry.title, titleRoom)}`,
      input.columns,
    )

    return {
      key: `s:${entry.id}`,
      id: entry.id,
      isCurrent: entry.id === input.currentId,
      isCommandOnly: entry.isCommandOnly,
      label,
    }
  })

  const focused = rowsSource.find(entry => entry.id === input.focusedId) ?? rowsSource[0]

  const detail =
    focused === undefined
      ? ['没有可显示的会话']
      : [
          `路径：${focused.cwd}`,
          `会话：${focused.id}`,
          `最后提问：${focused.lastUser || '—'}`,
          isSameProject(
            focused.path,
            input.currentTranscriptPath,
            input.platform === 'windows',
          )
            ? 'Enter 原地切换'
            : 'Enter 新窗口打开',
        ].map(line => truncateCells(line, input.columns))

  return {
    header,
    rows,
    detail,
    total: rowsSource.length,
    projectCount,
  }
}

export function formatHeadlessSummary(
  entries: readonly SessionEntry[],
  projectCount: number,
  limit = 10,
): string {
  const lines = [`共 ${entries.length} 个会话 · ${projectCount} 个项目`]

  for (const entry of entries.slice(0, limit)) {
    const line = `${formatStamp(entry.lastActivity, Date.now())}  ${entry.project}  ${entry.title}`
    lines.push(truncateCells(line, 120))
  }

  return lines.join('\n')
}
