import type { SessionEntry } from '../types'

export type HeadInfo = {
  cwd?: string
  title?: string
  hasRealPrompt: boolean
}

export type TailInfo = {
  lastActivity?: number
  lastUser?: string
}

export type HistoryPrompt = {
  firstAny?: string
  firstNonCommand?: string
  lastNonCommand?: string
}

type Row = Record<string, unknown>

function oneLine(text: string, max = 200): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, max)
}

function parseLine(line: string): Row | undefined {
  const trimmed = line.trim()
  if (trimmed === '') return undefined
  try {
    const value: unknown = JSON.parse(trimmed)
    return typeof value === 'object' && value !== null
      ? (value as Row)
      : undefined
  } catch {
    return undefined
  }
}

function textOf(content: unknown): string | undefined {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return undefined
  const parts = content
    .filter(
      (block): block is { type: 'text'; text: string } =>
        typeof block === 'object' &&
        block !== null &&
        (block as Row).type === 'text' &&
        typeof (block as Row).text === 'string',
    )
    .map(block => block.text)
  return parts.length > 0 ? parts.join(' ') : undefined
}

function realUserText(row: Row): string | undefined {
  if (row.type !== 'user' || row.isMeta === true || row.isSidechain === true) {
    return undefined
  }
  const message = row.message
  const content =
    typeof message === 'object' && message !== null
      ? (message as Row).content
      : undefined
  const text = textOf(content)
  if (text === undefined) return undefined
  const trimmed = text.trim()
  if (trimmed === '' || trimmed.startsWith('<')) return undefined
  return oneLine(trimmed)
}

export function parseHead(text: string): HeadInfo {
  let cwd: string | undefined
  let summary: string | undefined
  let firstUser: string | undefined

  for (const line of text.split('\n')) {
    const row = parseLine(line)
    if (row === undefined) continue
    if (cwd === undefined && typeof row.cwd === 'string' && row.cwd !== '') {
      cwd = row.cwd
    }
    if (summary === undefined && row.type === 'summary') {
      const value = row.summary
      if (typeof value === 'string' && value.trim() !== '') {
        summary = oneLine(value)
      }
    }
    if (firstUser === undefined) {
      const candidate = realUserText(row)
      if (candidate !== undefined) firstUser = candidate
    }
  }

  return {
    cwd,
    title: summary ?? firstUser,
    hasRealPrompt: firstUser !== undefined,
  }
}

export function parseTail(text: string): TailInfo {
  let lastActivity: number | undefined
  let lastUser: string | undefined

  for (const line of text.split('\n')) {
    const row = parseLine(line)
    if (row === undefined) continue

    if (typeof row.timestamp === 'string') {
      const parsed = Date.parse(row.timestamp)
      if (Number.isFinite(parsed)) lastActivity = parsed
    }

    const candidate = realUserText(row)
    if (candidate !== undefined) lastUser = candidate
  }

  const result: TailInfo = {}
  if (lastActivity !== undefined) result.lastActivity = lastActivity
  if (lastUser !== undefined) result.lastUser = lastUser
  return result
}

export function parseHistory(text: string): Map<string, HistoryPrompt> {
  const index = new Map<string, HistoryPrompt>()

  for (const line of text.split('\n')) {
    const row = parseLine(line)
    if (row === undefined) continue
    if (typeof row.sessionId !== 'string' || row.sessionId === '') continue
    if (typeof row.display !== 'string') continue

    const display = row.display.trim()
    if (display === '') continue

    const entry = index.get(row.sessionId) ?? {}
    if (entry.firstAny === undefined) entry.firstAny = oneLine(display)
    if (!display.startsWith('/') && !display.startsWith('<')) {
      if (entry.firstNonCommand === undefined) {
        entry.firstNonCommand = oneLine(display)
      }
      entry.lastNonCommand = oneLine(display)
    }
    index.set(row.sessionId, entry)
  }

  return index
}
