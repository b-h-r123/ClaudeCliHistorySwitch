import {
  atom,
  read,
  update,
  type EngineInterface,
  type Register,
  type RenderSurface,
  type UiPane,
} from 'claude-code'

import type { ScanStatus, SessionContext, SessionEntry } from '../types'
import { activateSession, resumeCommand } from './activate'
import { scanSessions, type ScanOptions, type ScanResult } from './scan'
import { truncateCells, visibleSessions } from './sessions'
import { buildPaneView, formatHeadlessSummary, type PaneView } from './view'

const PANE_ID = 'history'

const sessionsAtom = atom(
  { plugin: 'session-history', key: 'sessions' } as const,
  [] as SessionEntry[],
  { shape: 'sessions-v1' },
)

const contextAtom = atom(
  { plugin: 'session-history', key: 'context' } as const,
  { currentId: '', transcriptPath: '', platform: 'unknown' } as SessionContext,
  { shape: 'context-v1' },
)

const filterAtom = atom(
  { plugin: 'session-history', key: 'filter' } as const,
  '',
)

const focusedIdAtom = atom(
  { plugin: 'session-history', key: 'focusedId' } as const,
  '',
)

const isFilterFocusedAtom = atom(
  { plugin: 'session-history', key: 'isFilterFocused' } as const,
  false,
)

const isShowingAllAtom = atom(
  { plugin: 'session-history', key: 'isShowingAll' } as const,
  false,
)

const statusAtom = atom(
  { plugin: 'session-history', key: 'status' } as const,
  'idle' as ScanStatus,
)

const messageAtom = atom(
  { plugin: 'session-history', key: 'message' } as const,
  '',
)

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function refresh($: EngineInterface): Promise<ScanResult> {
  await update($, statusAtom, () => 'scanning')

  try {
    const info = await $.session.info()
    const platform = (info.platform ?? 'unknown') as ScanOptions['platform']
    const result = await scanSessions($, {
      currentTranscriptPath: info.transcriptPath,
      platform,
    })
    const currentId = await $.session.id()

    await update($, sessionsAtom, () => result.entries)
    await update($, contextAtom, () => ({
      currentId,
      transcriptPath: info.transcriptPath,
      platform,
    }))
    await update($, messageAtom, () => result.error ?? '')
    await update($, statusAtom, () =>
      result.error !== undefined ? 'error' : 'ready',
    )

    const focusedId = await read($, focusedIdAtom)
    if (!result.entries.some(entry => entry.id === focusedId)) {
      await update($, focusedIdAtom, () => result.entries[0]?.id ?? '')
    }

    return result
  } catch (error) {
    const message = messageOf(error)
    await update($, messageAtom, () => message)
    await update($, statusAtom, () => 'error')
    return { entries: [], root: '', projectCount: 0, error: message }
  }
}

async function focusKey($: EngineInterface, key: string): Promise<void> {
  await $.ui.focus({ requestId: PANE_ID, key })
}

async function focusFirst($: EngineInterface, view: PaneView): Promise<void> {
  await focusKey($, view.rows[0]?.key ?? 'filter')
}

async function toggleAll($: EngineInterface): Promise<void> {
  const next = !(await read($, isShowingAllAtom))
  await update($, isShowingAllAtom, () => next)
  await $.store.set('show-command-only', next)
}

async function focusFilterIfAllowed($: EngineInterface): Promise<void> {
  if (await read($, isFilterFocusedAtom)) return
  await focusKey($, 'filter')
}

async function toggleAllIfAllowed($: EngineInterface): Promise<void> {
  if (await read($, isFilterFocusedAtom)) return
  await toggleAll($)
}

async function refreshIfAllowed($: EngineInterface): Promise<void> {
  if (await read($, isFilterFocusedAtom)) return
  await refresh($)
}

export async function resetFilterForOpen(
  $: EngineInterface,
  isOpen: boolean,
): Promise<void> {
  if (isOpen) return
  await update($, filterAtom, () => '')
}

async function focusVisibleRow(
  $: EngineInterface,
  entries: readonly SessionEntry[],
  preferredId: string,
): Promise<void> {
  const [filter, showAll] = await Promise.all([
    read($, filterAtom),
    read($, isShowingAllAtom),
  ])
  const visible = visibleSessions(entries, {
    query: filter,
    showCommandOnly: showAll,
  })
  const target = visible.find(entry => entry.id === preferredId) ?? visible[0]

  try {
    await $.ui.focus({
      requestId: PANE_ID,
      key: target === undefined ? 'filter' : `s:${target.id}`,
    })
  } catch {
    // Focus is a request; the pane's own hint covers a refusal.
  }
}

async function pick(
  $: EngineInterface,
  entry: SessionEntry,
  surface?: RenderSurface,
): Promise<void> {
  await $.ui.close({ id: PANE_ID })

  const [context, info] = await Promise.all([
    read($, contextAtom),
    $.session.info(),
  ])

  const result = await activateSession(
    $,
    { id: entry.id, path: entry.path, cwd: entry.cwd },
    {
      currentTranscriptPath: context.transcriptPath,
      platform: context.platform,
      pluginRoot: $.plugin.root,
      canOpenWindow: !info.isWorkspaceRemote && !info.isHosted,
      ...(surface !== undefined ? { surface } : {}),
    },
  )

  if (result === 'current') {
    $.ui.toast('已经是当前会话')
  } else if (result === 'opened-window') {
    $.ui.toast('已在新窗口启动')
  } else if (result === 'copied') {
    $.ui.toast('无法打开新窗口，命令已复制')
  } else if (result === 'copy-failed') {
    const command = resumeCommand(entry.cwd, entry.id, context.platform)
    $.ui.log(command)
    $.ui.toast(`无法复制，请手动运行：${command}`)
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: PANE_ID,
      description: '浏览所有项目的会话历史',
    })

    const saved = await $.store.get('show-command-only')
    if (saved === true) {
      await update($, isShowingAllAtom, () => true)
    }

    return next(e)
  })

  on('command.run', { command: PANE_ID }, async $ => {
    let existing: UiPane | undefined
    try {
      existing = (await $.ui.panes()).find(pane => pane.id === PANE_ID)
    } catch {
      existing = undefined
    }

    const wasOpen = existing !== undefined
    const wasFocused = existing?.isFocused === true

    // An open pane that lost the keyboard cannot be focused in place; close
    // and reopen so the surface can grant the keyboard again.
    if (wasOpen && !wasFocused) {
      try {
        await $.ui.close({ id: PANE_ID })
      } catch {
        // The open below is the real attempt.
      }
    }

    await resetFilterForOpen($, wasOpen)

    const result = await refresh($)
    const surfaces = await $.session.surfaces()

    if (surfaces.length === 0) {
      return {
        text: formatHeadlessSummary(result.entries, result.projectCount),
      }
    }

    const opened = await $.ui.open({
      id: PANE_ID,
      title: '会话历史',
      focus: true,
      closeOnEscape: true,
      holdToasts: true,
      rows: 20,
    })

    if (!opened.isPlaced) {
      return {
        text: `${formatHeadlessSummary(result.entries, result.projectCount)}\n（面板未显示：${opened.reason}）`,
      }
    }

    if (!wasOpen || !wasFocused) {
      const focusedId = await read($, focusedIdAtom)
      await focusVisibleRow($, result.entries, focusedId)
    }

    return {}
  }).catch(($, e, next) =>
    next.called ? next(e) : { text: '无法打开会话历史面板' },
  )

  on('ui.render', { component: 'Pane', requestId: PANE_ID }, async ($, e) => {
    const { Box, Text, Button, Input } = $.ui.resolve(e)

    const [entries, context, filter, focusedId, isShowingAll, status, message] =
      await Promise.all([
        read($, sessionsAtom),
        read($, contextAtom),
        read($, filterAtom),
        read($, focusedIdAtom),
        read($, isShowingAllAtom),
        read($, statusAtom),
        read($, messageAtom),
      ])

    const columns = e.props.bodyColumns
    const view = buildPaneView({
      entries,
      query: filter,
      showCommandOnly: isShowingAll,
      currentId: context.currentId,
      focusedId,
      currentTranscriptPath: context.transcriptPath,
      platform: context.platform,
      columns,
      nowMs: Date.now(),
    })

    const byId = new Map(entries.map(entry => [entry.id, entry]))
    const pickRow = (id: string, surface?: RenderSurface) => {
      const entry = byId.get(id)
      if (entry !== undefined) void pick($, entry, surface)
    }

    return (
      <Box flexDirection="column" width={columns}>
        <Text>{truncateCells(view.header, columns)}</Text>

        {e.props.isFocused === false && (
          <Text dimColor>
            {truncateCells(
              '面板未聚焦：点击面板或按 Ctrl+X Tab，再用 ↑↓ 选择、Enter 恢复',
              columns,
            )}
          </Text>
        )}

        <Input
          key="filter"
          label="筛选"
          value={filter}
          placeholder="输入关键字筛选（标题 / 项目 / ID）"
          autoFocus={view.rows.length === 0 || undefined}
          onInput={value => {
            void update($, filterAtom, () => value)
          }}
          onSubmit={() => {
            void focusFirst($, view)
          }}
        />

        <Box flexDirection="column">
          {view.rows.length === 0 ? (
            <Text dimColor>没有找到会话</Text>
          ) : (
            view.rows.map((row, index) => (
              <Button
                key={row.key}
                plain
                autoFocus={index === 0 || undefined}
                onPress={press => pickRow(row.id, press.surface)}
              >
                <Text dimColor={row.isCommandOnly}>{row.label}</Text>
              </Button>
            ))
          )}
        </Box>

        <Box flexDirection="column">
          {view.detail.map((line, index) => (
            <Text key={`detail:${index}`} dimColor>
              {line}
            </Text>
          ))}
        </Box>

        {status === 'scanning' && <Text dimColor>正在扫描…</Text>}
        {message !== '' && (
          <Text dimColor>{truncateCells(message, columns)}</Text>
        )}

        <Box flexDirection="row" gap={1}>
          <Button
            key="act:filter"
            hotkey="f"
            onPress={() => focusFilterIfAllowed($)}
          >
            筛选
          </Button>
          <Button
            key="act:all"
            hotkey="a"
            onPress={() => toggleAllIfAllowed($)}
          >
            {isShowingAll ? '隐藏空会话' : '显示空会话'}
          </Button>
          <Button
            key="act:refresh"
            hotkey="r"
            onPress={() => refreshIfAllowed($)}
          >
            刷新
          </Button>
        </Box>

        <Text dimColor>
          {truncateCells(
            '↑↓ 选择 · Enter 恢复 · f 筛选 · a 空会话 · r 刷新 · Esc 关闭',
            columns,
          )}
        </Text>
      </Box>
    )
  })

  on('ui.focus', { requestId: PANE_ID }, async ($, e, next) => {
    const element = e.element

    if (typeof element === 'string' && element.startsWith('s:')) {
      const id = element.slice(2)
      if ((await read($, focusedIdAtom)) !== id) {
        await update($, focusedIdAtom, () => id)
      }
    }

    const isFilter = element === 'filter'
    if ((await read($, isFilterFocusedAtom)) !== isFilter) {
      await update($, isFilterFocusedAtom, () => isFilter)
    }

    return next(e)
  })
}
