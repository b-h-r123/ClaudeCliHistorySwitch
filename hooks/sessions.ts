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

export function buildEntry(input: {
  id: string
  path: string
  mtimeMs: number
  sizeBytes: number
  head: HeadInfo
  tail: TailInfo
  history?: HistoryPrompt
}): SessionEntry {
  const cwd = input.head.cwd ?? ''
  const title =
    input.head.title ??
    input.history?.firstNonCommand ??
    input.history?.firstAny ??
    '（空会话）'

  return {
    id: input.id,
    path: input.path,
    cwd,
    project: projectName(cwd),
    title,
    isCommandOnly:
      !input.head.hasRealPrompt && input.history?.firstNonCommand === undefined,
    lastUser: input.tail.lastUser ?? input.history?.lastNonCommand ?? '',
    lastActivity: input.tail.lastActivity ?? input.mtimeMs,
    mtimeMs: input.mtimeMs,
    sizeBytes: input.sizeBytes,
  }
}

export function matchesQuery(entry: SessionEntry, terms: readonly string[]): boolean {
  const haystack = `${entry.title} ${entry.project} ${entry.cwd} ${entry.id}`.toLowerCase()
  return terms.every(term => haystack.includes(term))
}

export function visibleSessions(
  entries: readonly SessionEntry[],
  options: { query: string; showCommandOnly: boolean; limit?: number },
): SessionEntry[] {
  const terms = options.query
    .toLowerCase()
    .split(/\s+/)
    .filter(term => term !== '')

  return [...entries]
    .sort((a, b) => b.lastActivity - a.lastActivity)
    .filter(
      entry =>
        (options.showCommandOnly || !entry.isCommandOnly) &&
        matchesQuery(entry, terms),
    )
    .slice(0, options.limit ?? 300)
}

function parentDir(path: string): string | undefined {
  if (path === '') return undefined
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  if (cut <= 0) return undefined
  return path.slice(0, cut)
}

export function isSameProject(
  aPath: string,
  bPath: string,
  caseInsensitive: boolean,
): boolean {
  const a = parentDir(aPath)
  const b = parentDir(bPath)
  if (a === undefined || b === undefined) return false
  return caseInsensitive ? a.toLowerCase() === b.toLowerCase() : a === b
}

function isWide(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  )
}

export function displayWidth(text: string): number {
  let width = 0
  for (const char of text) {
    width += isWide(char.codePointAt(0) ?? 0) ? 2 : 1
  }
  return width
}

export function truncateCells(text: string, maxCells: number): string {
  if (maxCells <= 1) return '…'

  let width = 0
  let out = ''
  for (const char of text) {
    const charWidth = isWide(char.codePointAt(0) ?? 0) ? 2 : 1
    if (width + charWidth > maxCells - 1) return `${out}…`
    width += charWidth
    out += char
  }
  return out
}

export function formatStamp(ms: number, nowMs: number): string {
  const diff = Math.max(0, nowMs - ms)
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`

  const date = new Date(ms)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function projectName(cwd: string): string {
  const trimmed = cwd.replace(/[\\/]+$/, '')
  if (trimmed === '') return '（未知项目）'
  const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  const name = cut >= 0 ? trimmed.slice(cut + 1) : trimmed
  return name === '' ? '（未知项目）' : name
}
