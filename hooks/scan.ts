import type { EngineInterface, FsEntry } from 'claude-code'

import type { SessionEntry } from '../types'
import {
  buildEntry,
  parseHead,
  parseHistory,
  parseTail,
  type HistoryPrompt,
} from './sessions'

export type ScanOptions = {
  currentTranscriptPath: string
  platform: 'macos' | 'windows' | 'wsl' | 'linux' | 'unknown'
}

export type ScanResult = {
  entries: SessionEntry[]
  root: string
  projectCount: number
  error?: string
}

const CACHE_KEY = 'scan-v1'
const HEAD_BYTES = 65_536
const TAIL_BYTES = 32_768
const HISTORY_BYTES = 4 * 1024 * 1024
const SCAN_LIMIT = 500

type Meta = Pick<
  SessionEntry,
  | 'cwd'
  | 'project'
  | 'title'
  | 'isCommandOnly'
  | 'lastUser'
  | 'lastActivity'
>

type CacheEntry = { size: number; mtimeMs: number; meta: Meta }
type Cache = { v: 1; entries: Record<string, CacheEntry> }

function separatorOf(platform: string): string {
  return platform === 'windows' ? '\\' : '/'
}

function parentOf(path: string): string | undefined {
  if (path === '') return undefined
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return cut <= 0 ? undefined : path.slice(0, cut)
}

function joinPath(dir: string, name: string, sep: string): string {
  return `${dir.replace(/[\\/]+$/, '')}${sep}${name}`
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function projectsRoot(
  transcriptPath: string,
  home: string | undefined,
  platform: string,
): string | undefined {
  if (transcriptPath !== '') {
    const projectDir = parentOf(transcriptPath)
    const root = projectDir === undefined ? undefined : parentOf(projectDir)
    if (root !== undefined) return root
  }

  if (home === undefined || home === '') return undefined
  const sep = separatorOf(platform)
  return `${home.replace(/[\\/]+$/, '')}${sep}.claude${sep}projects`
}

function readCache(raw: unknown): Cache {
  if (typeof raw !== 'object' || raw === null) return { v: 1, entries: {} }
  const candidate = raw as { v?: unknown; entries?: unknown }
  if (
    candidate.v !== 1 ||
    typeof candidate.entries !== 'object' ||
    candidate.entries === null
  ) {
    return { v: 1, entries: {} }
  }
  return { v: 1, entries: candidate.entries as Record<string, CacheEntry> }
}

async function readRange(
  $: EngineInterface,
  path: string,
  offset: number,
  length: number,
): Promise<string> {
  if (length <= 0) return ''
  return $.fs.read(path, { offset, length })
}

async function readHistory(
  $: EngineInterface,
  path: string,
): Promise<Map<string, HistoryPrompt>> {
  try {
    const stat = await $.fs.stat(path)
    if (stat.size === 0) return new Map()
    const length = Math.min(stat.size, HISTORY_BYTES)
    const offset = Math.max(0, stat.size - length)
    return parseHistory(await readRange($, path, offset, length))
  } catch {
    return new Map()
  }
}

export async function scanSessions(
  $: EngineInterface,
  options: ScanOptions,
): Promise<ScanResult> {
  const home =
    (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME'))
  const root = projectsRoot(options.currentTranscriptPath, home, options.platform)
  if (root === undefined) {
    return {
      entries: [],
      root: '',
      projectCount: 0,
      error: '找不到 ~/.claude/projects',
    }
  }

  const sep = separatorOf(options.platform)
  const cache = readCache(await $.store.get(CACHE_KEY))
  const historyRoot = parentOf(root)
  const history =
    historyRoot === undefined
      ? new Map<string, HistoryPrompt>()
      : await readHistory($, joinPath(historyRoot, 'history.jsonl', sep))

  let rootEntries: FsEntry[]
  try {
    rootEntries = await $.fs.list(root)
  } catch (error) {
    return {
      entries: [],
      root,
      projectCount: 0,
      error: messageOf(error),
    }
  }

  const entries: SessionEntry[] = []
  const nextCache: Record<string, CacheEntry> = {}

  for (const dirEntry of rootEntries) {
    if (dirEntry.kind !== 'dir') continue
    const projectDir = joinPath(root, dirEntry.name, sep)

    let files: FsEntry[]
    try {
      files = await $.fs.list(projectDir)
    } catch {
      continue
    }

    for (const file of files) {
      if (file.kind !== 'file' || !file.name.endsWith('.jsonl')) continue

      const path = joinPath(projectDir, file.name, sep)
      const id = file.name.slice(0, -'.jsonl'.length)
      const cached = cache.entries[path]
      let meta: Meta | undefined

      if (
        cached !== undefined &&
        typeof cached === 'object' &&
        cached !== null &&
        cached.size === file.size &&
        cached.mtimeMs === file.mtimeMs &&
        typeof cached.meta === 'object' &&
        cached.meta !== null
      ) {
        meta = cached.meta
      }

      if (meta === undefined) {
        try {
          const headLength = Math.min(HEAD_BYTES, file.size)
          const tailLength = Math.min(TAIL_BYTES, file.size)
          const headText = await readRange($, path, 0, headLength)
          const tailText = await readRange(
            $,
            path,
            file.size - tailLength,
            tailLength,
          )
          const entry = buildEntry({
            id,
            path,
            mtimeMs: file.mtimeMs,
            sizeBytes: file.size,
            head: parseHead(headText),
            tail: parseTail(tailText),
            history: history.get(id),
          })
          meta = {
            cwd: entry.cwd,
            project: entry.project,
            title: entry.title,
            isCommandOnly: entry.isCommandOnly,
            lastUser: entry.lastUser,
            lastActivity: entry.lastActivity,
          }
        } catch {
          meta = {
            cwd: '',
            project: '（未知项目）',
            title: '（无法读取）',
            isCommandOnly: true,
            lastUser: '',
            lastActivity: file.mtimeMs,
          }
        }
      }

      entries.push({
        id,
        path,
        ...meta,
        mtimeMs: file.mtimeMs,
        sizeBytes: file.size,
      })
      nextCache[path] = { size: file.size, mtimeMs: file.mtimeMs, meta }
    }
  }

  const sorted = [...entries]
    .sort((a, b) => b.lastActivity - a.lastActivity)
    .slice(0, SCAN_LIMIT)

  const payload: Cache = { v: 1, entries: nextCache }
  try {
    await $.store.set(CACHE_KEY, payload)
  } catch {
    // best-effort cache
  }

  return {
    entries: sorted,
    root,
    projectCount: new Set(sorted.map(entry => entry.cwd)).size,
  }
}
