# session-history（`/history`）实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 给 Claude Code 增加 `/history`：一个跨所有本地项目的会话列表面板，上下键选择，同项目原地恢复，其他项目在新终端窗口打开。

**Architecture:** 一个 function-hook 模组。`hooks/sessions.ts` 是纯解析/筛选/格式化；`hooks/scan.ts` 用 `$.fs`/`$.store` 扫描 `~/.claude/projects`；`hooks/view.ts` 把状态变成面板行/详情；`hooks/activate.ts` 负责原地恢复与新窗口；`hooks/register.tsx` 注册命令、持有状态、绘制 Pane。无第三方依赖。

**Tech Stack:** TypeScript/TSX（`claude-code` 模组 API，2.1.332）、`claude plugin test`、`claude plugin validate`、Windows PowerShell 5.1+（仅新窗口）。

**Spec:** `docs/superpowers/specs/2026-11-28-claude-history-design.md`

## Global Constraints

- 插件名 `session-history`；命令 `/history`；pane id 与 `requestId` 都是 `history`；pane 标题 `会话历史`。
- 只用 `$` 与标准 JS；模组里不 `import` Node 内置模块，不引入第三方依赖。
- 模组只在本机读取：`~/.claude/projects/**/*.jsonl`、`~/.claude/history.jsonl`；不联网，不把内容发给模型。
- 扫描上限 500 条；面板渲染上限 300 条；头部读 65536 字节，尾部读 32768 字节；history 文件只读最后 4 MiB。
- 状态键与类型（`types/index.d.ts`）：`sessions`（`Shaped<SessionEntry[]>`，shape `sessions-v1`）、`context`（`Shaped<{ currentId: string; transcriptPath: string; platform: string }>`，shape `context-v1`）、`filter`、`focusedId`、`isFilterFocused`、`isShowingAll`、`status`、`message`。
- `$.store` 键：缓存 `scan-v1`，偏好 `show-command-only`。
- 同项目判断：目标 JSONL 的父目录与当前 `transcriptPath` 的父目录相同；Windows 比较时忽略大小写。跨项目**绝不**调用 `/resume`。
- 原地恢复最多轮询 10 次、每次 300 ms；失败/超时走新窗口；新窗口失败复制命令。
- 面板宽度取 `e.props.bodyColumns`；中文字符按 2 列计算，行必须截断不换行。
- 每个提交信息末尾带 `Co-Authored-By: Claude Code <noreply@anthropic.com>`。

## Review Focus

1. **同项目/跨项目判断错误**：Enter 会调 `/resume` 并报“不存在”，或什么都不发生。期望：同项目切换；跨项目开新窗口；两者都失败时 toast 并复制命令。
2. **损坏/截断/超大 JSONL**（25 MB、尾部半行、非法 JSON）：崩溃或整表为空。期望：跳过坏行，仍列出其余会话。
3. **只有命令或空会话**：标题变成乱码或列表被 `/exit` 淹没。期望：默认隐藏，`a` 显示时标题可读且 dim。
4. **非 ASCII 标题/路径靠近面板宽度**：溢出、换行、面板错位。期望：按显示列数截断，加 `…`。
5. **新窗口启动失败或恢复静默失败**（`claude` 不在 PATH、PowerShell 被禁、远程终端）：误报成功。期望：轮询会话 ID 验证；失败时复制 `cd … && claude --resume …` 并 toast；不会留下“已打开”的假象。

---

### Task 1: 脚手架 + JSONL 头/尾/历史解析

**Files:**
- Create: `.claude-plugin/plugin.json`
- Create: `.claude-plugin/marketplace.json`
- Create: `hooks/hooks.json`
- Create: `hooks/register.tsx`
- Create: `types/index.d.ts`
- Create: `tsconfig.json`
- Create: `.gitignore`
- Create: `hooks/sessions.ts`
- Test: `hooks/sessions.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `export type SessionEntry = { id: string; path: string; cwd: string; project: string; title: string; isCommandOnly: boolean; lastUser: string; lastActivity: number; mtimeMs: number; sizeBytes: number }`（在 `types/index.d.ts`，`sessions.ts` 从 `../types` 导入）
  - `export type HeadInfo = { cwd?: string; title?: string; hasRealPrompt: boolean }`
  - `export type TailInfo = { lastActivity?: number; lastUser?: string }`
  - `export type HistoryPrompt = { firstAny?: string; firstNonCommand?: string; lastNonCommand?: string }`
  - `export function parseHead(text: string): HeadInfo`
  - `export function parseTail(text: string): TailInfo`
  - `export function parseHistory(text: string): Map<string, HistoryPrompt>`

- [ ] **Step 1: 写脚手架文件**

`plugin.json`：
```json
{
  "name": "session-history",
  "version": "0.1.0",
  "description": "跨项目浏览并恢复 Claude Code 会话（/history）",
  "types": "./types/index.d.ts"
}
```

`marketplace.json`：
```json
{
  "name": "bhr-mods",
  "owner": { "name": "bhr" },
  "plugins": [{ "name": "session-history", "source": "./" }]
}
```

`hooks/hooks.json`：
```json
{ "modules": ["./register.tsx"] }
```

`register.tsx`（本任务只要求能加载）：
```tsx
import type { Register } from 'claude-code'

export const register: Register = on => {
  on('session.start', ($, e, next) => next(e))
}
```

`types/index.d.ts`：定义 `SessionEntry`、`ScanStatus = 'idle' | 'scanning' | 'ready' | 'error'`、`SessionContext = { currentId: string; transcriptPath: string; platform: string }`，以及 `declare module 'claude-code' { interface PluginState { 'session-history': { sessions: Shaped<SessionEntry[]>; context: Shaped<SessionContext>; filter: string; focusedId: string; isFilterFocused: boolean; isShowingAll: boolean; status: ScanStatus; message: string } } }`。

`tsconfig.json`（引擎加载后会生成 `.claude-plugin/types/tsconfig.json`）：
```json
{
  "extends": "./.claude-plugin/types/tsconfig.json",
  "include": ["hooks", "types"]
}
```

`.gitignore`：`.claude-plugin/types/`、`node_modules/`、`*.log`。

- [ ] **Step 2: 写失败的解析测试**

在 `hooks/sessions.test.ts` 写（只列断言，导入 `expect, test` from `'claude-code/testing'`）：

```ts
test('parseHead takes the first real prompt, cwd, and normalizes whitespace', () => {
  const text = [
    JSON.stringify({ type: 'mode', sessionId: 'x' }),
    JSON.stringify({ type: 'user', isMeta: true, cwd: 'C:\\p', message: { role: 'user', content: '<local-command-caveat>x' } }),
    JSON.stringify({ type: 'user', cwd: 'C:\\p', message: { role: 'user', content: '  第一行\n\n 第二行  ' } }),
  ].join('\n')
  expect(parseHead(text)).toEqual({ cwd: 'C:\\p', title: '第一行 第二行', hasRealPrompt: true })
})

test('parseHead reads text blocks and prefers a summary', () => {
  const text = [
    JSON.stringify({ type: 'summary', summary: '摘要标题' }),
    JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: '正文' }] } }),
  ].join('\n')
  expect(parseHead(text)).toEqual({ cwd: undefined, title: '摘要标题', hasRealPrompt: true })
})

test('parseHead marks command-only sessions', () => {
  const text = JSON.stringify({ type: 'user', message: { role: 'user', content: '<command-name>/exit</command-name>' } })
  expect(parseHead(text)).toEqual({ cwd: undefined, title: undefined, hasRealPrompt: false })
})

test('parseTail ignores a cut last line', () => {
  const text = [
    JSON.stringify({ type: 'user', timestamp: '2026-11-28T02:00:00.000Z', message: { role: 'user', content: '最后一个问题' } }),
    '{"type":"assistant","timestamp":"2026-11-28T03:00:00.000Z"',
  ].join('\n')
  expect(parseTail(text)).toEqual({ lastActivity: Date.parse('2026-11-28T02:00:00.000Z'), lastUser: '最后一个问题' })
})

test('parseHistory keeps first/last non-command prompts per session', () => {
  const text = [
    JSON.stringify({ sessionId: 'a', display: '/model x' }),
    JSON.stringify({ sessionId: 'a', display: '第一问' }),
    JSON.stringify({ sessionId: 'a', display: '第二问' }),
  ].join('\n')
  expect(parseHistory(text).get('a')).toEqual({ firstAny: '/model x', firstNonCommand: '第一问', lastNonCommand: '第二问' })
})
```

- [ ] **Step 3: 跑测试确认失败**

Run: `claude plugin test "D:\ClaudeCodeHistory"`
Expected: FAIL（`./sessions` 不存在或导出缺失）。

- [ ] **Step 4: 实现三个解析函数**

`parseHead`：逐行 `JSON.parse`（坏行跳过）；`cwd` 取第一个 `cwd`；`summary` 取第一个 `type === 'summary'` 的 `summary`；`firstUser` 取第一个 `type === 'user' && !isMeta && !isSidechain` 的文本；文本来自字符串 content 或 text block 数组；trim 后以 `<` 开头则忽略；`oneLine` 把连续空白压成单空格并截断 200 字符。返回 `{ cwd, title: summary ?? firstUser, hasRealPrompt: firstUser !== undefined }`。

`parseTail`：逐行解析；最后一个可解析的 `timestamp` 用 `Date.parse` 记入 `lastActivity`；反向遇到最后一个真实用户文本时记入 `lastUser`（同样跳过 `isMeta`/`isSidechain`/`<` 开头）。返回可能为空的对象。

`parseHistory`：逐行解析；`display` 必须是非空字符串；按 `sessionId` 累积 `firstAny`、`firstNonCommand`（不以 `/` 开头、不以 `<` 开头）、`lastNonCommand`；每项 `oneLine` 截断 200。

- [ ] **Step 5: 跑测试确认通过**

Run: `claude plugin test "D:\ClaudeCodeHistory"`
Expected: PASS。

- [ ] **Step 6: 验证插件清单**

Run: `claude plugin validate "D:\ClaudeCodeHistory"`
Expected: 无 refusal；模块能被读取。

- [ ] **Step 7: 提交**

```bash
git add .claude-plugin hooks types .gitignore
git commit -m "feat: scaffold session-history and parse session JSONL

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 2: 条目构建、筛选、格式化、同项目判断

**Files:**
- Modify: `hooks/sessions.ts`
- Test: `hooks/sessions.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `HeadInfo`、`TailInfo`、`HistoryPrompt`、`SessionEntry`。
- Produces:
  - `export function buildEntry(input: { id: string; path: string; mtimeMs: number; sizeBytes: number; head: HeadInfo; tail: TailInfo; history?: HistoryPrompt }): SessionEntry`
  - `export function matchesQuery(entry: SessionEntry, terms: readonly string[]): boolean`
  - `export function visibleSessions(entries: readonly SessionEntry[], options: { query: string; showCommandOnly: boolean; limit?: number }): SessionEntry[]`
  - `export function isSameProject(aPath: string, bPath: string, caseInsensitive: boolean): boolean`
  - `export function formatStamp(ms: number, nowMs: number): string`
  - `export function displayWidth(text: string): number`
  - `export function truncateCells(text: string, maxCells: number): string`
  - `export function projectName(cwd: string): string`

- [ ] **Step 1: 写失败的测试**

在 `sessions.test.ts` 追加：

```ts
test('buildEntry falls back through summary, history, and empty', () => {
  const base = { id: 'a', path: 'C:\\p\\a.jsonl', mtimeMs: 1000, sizeBytes: 10 }
  expect(buildEntry({ ...base, head: { cwd: 'D:\\work', hasRealPrompt: true, title: '头' }, tail: {} }).title).toBe('头')
  expect(buildEntry({ ...base, head: { cwd: 'D:\\work', hasRealPrompt: false }, tail: {}, history: { firstNonCommand: '历史' } }).title).toBe('历史')
  const empty = buildEntry({ ...base, head: { cwd: 'D:\\work', hasRealPrompt: false }, tail: {} })
  expect(empty.title).toBe('（空会话）')
  expect(empty.isCommandOnly).toBe(true)
  expect(empty.project).toBe('work')
})

test('buildEntry prefers tail lastUser, then history lastNonCommand', () => {
  const base = { id: 'a', path: 'p', mtimeMs: 1, sizeBytes: 1, head: { cwd: '', hasRealPrompt: true } }
  expect(buildEntry({ ...base, tail: { lastUser: '尾' }, history: { lastNonCommand: '史' } }).lastUser).toBe('尾')
  expect(buildEntry({ ...base, tail: {}, history: { lastNonCommand: '史' } }).lastUser).toBe('史')
  expect(buildEntry({ ...base, tail: {} }).lastUser).toBe('')
})

test('visibleSessions sorts, filters with AND terms, hides command-only', () => {
  const make = (id: string, title: string, cwd: string, isCommandOnly: boolean, lastActivity: number) =>
    ({ id, path: `${cwd}\\${id}.jsonl`, cwd, project: projectName(cwd), title, isCommandOnly, lastUser: '', lastActivity, mtimeMs: lastActivity, sizeBytes: 1 })
  const list = [
    make('a', '部署脚本', 'D:\\ops', false, 10),
    make('b', '部署 文档', 'D:\\docs', false, 30),
    make('c', '/exit', 'D:\\ops', true, 20),
  ]
  expect(visibleSessions(list, { query: '部署', showCommandOnly: false }).map(e => e.id)).toEqual(['b', 'a'])
  expect(visibleSessions(list, { query: '部署 ops', showCommandOnly: false }).map(e => e.id)).toEqual(['a'])
  expect(visibleSessions(list, { query: '', showCommandOnly: true }).map(e => e.id)).toEqual(['b', 'c', 'a'])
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
```

- [ ] **Step 2: 跑测试确认失败**

Run: `claude plugin test "D:\ClaudeCodeHistory"`
Expected: FAIL（导出缺失）。

- [ ] **Step 3: 实现**

- `buildEntry`：`cwd = head.cwd ?? ''`；`title = head.title ?? history?.firstNonCommand ?? history?.firstAny ?? '（空会话）'`；`isCommandOnly = !head.hasRealPrompt && history?.firstNonCommand === undefined`；`lastUser = tail.lastUser ?? history?.lastNonCommand ?? ''`；`lastActivity = tail.lastActivity ?? mtimeMs`；`project = projectName(cwd)`。
- `matchesQuery`：`terms` 已由调用方小写；把 `title + ' ' + project + ' ' + cwd + ' ' + id` 小写后，每个 term 都 `includes`。
- `visibleSessions`：先按 `lastActivity` 降序排序，再按 `showCommandOnly` 与 query 过滤，最后 `slice(0, limit ?? 300)`；query 按 `/\s+/` 切分并小写。
- `isSameProject`：`dirOf` 同时识别 `/` 与 `\`；路径为空或没有父目录时返回 `false`；`caseInsensitive` 时两边 `toLowerCase()`。
- `displayWidth`：逐 code point；CJK 区段（`0x1100-0x115F`、`0x2E80-0xA4CF`、`0xAC00-0xD7A3`、`0xF900-0xFAFF`、`0xFE30-0xFE4F`、`0xFF00-0xFF60`、`0xFFE0-0xFFE6`、`0x20000-0x3FFFD`）算 2，其余 1。
- `truncateCells`：累计宽度，超出前截断并追加 `…`（`maxCells <= 1` 时返回 `…`）；恰好等于上限时不加省略号。
- `formatStamp`：差值 `<60s` → `刚刚`；`<60m` → `N 分钟前`；`<24h` → `N 小时前`；否则本地时间 `MM-DD HH:mm`，月/日/时/分补零。
- `projectName`：取最后一个 `/` 或 `\` 后的段；为空返回 `cwd` 或 `（未知项目）`。

- [ ] **Step 4: 跑测试确认通过**

Run: `claude plugin test "D:\ClaudeCodeHistory"`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add hooks/sessions.ts hooks/sessions.test.ts
git commit -m "feat: build, filter, and format session entries

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 3: 扫描 `~/.claude/projects` 与缓存

**Files:**
- Create: `hooks/scan.ts`
- Test: `hooks/scan.test.ts`

**Interfaces:**
- Consumes: Task 1/2 的 `parseHead`、`parseTail`、`parseHistory`、`buildEntry`、`SessionEntry`。
- Produces:
  - `export type ScanResult = { entries: SessionEntry[]; root: string; projectCount: number; error?: string }`
  - `export type ScanOptions = { currentTranscriptPath: string; platform: 'macos' | 'windows' | 'wsl' | 'linux' | 'unknown' }`
  - `export async function scanSessions($: Engine, options: ScanOptions): Promise<ScanResult>`
  - `export function projectsRoot(transcriptPath: string, home: string | undefined, platform: string): string | undefined`

- [ ] **Step 1: 写失败的测试**

`hooks/scan.test.ts` 用假 host（纯对象，最后 `as unknown as Engine`），`$.fs.list` 返回预置目录，`$.fs.read` 支持 `{offset,length}`，`$.fs.stat` 返回文件大小，`$.store` 用 `Map`，`$.env.get('USERPROFILE')` 返回 `C:\home`。断言：

```ts
test('scanSessions reads head/tail, sorts, and counts projects', async () => {
  const host = fakeHost({
    'C:\\home\\.claude\\projects\\P1\\a.jsonl': [head('D:\\a', 'A 会话'), tail('2026-11-28T01:00:00.000Z')].join('\n'),
    'C:\\home\\.claude\\projects\\P2\\b.jsonl': [head('D:\\b', 'B 会话'), tail('2026-11-28T02:00:00.000Z')].join('\n'),
    'C:\\home\\.claude\\history.jsonl': '',
  }, {
    'C:\\home\\.claude\\projects\\P1\\a.jsonl': 100,
    'C:\\home\\.claude\\projects\\P2\\b.jsonl': 200,
  })
  const result = await scanSessions(host, { currentTranscriptPath: 'C:\\home\\.claude\\projects\\P1\\current.jsonl', platform: 'windows' })
  expect(result.entries.map(e => e.id)).toEqual(['b', 'a'])
  expect(result.projectCount).toBe(2)
  expect(result.error).toBeUndefined()
})

test('the second scan reuses the cache and a changed file is re-read', async () => {
  // 第一次扫描后记录 read 次数；第二次不变；把 a.jsonl 的 mtime 改掉后再扫，只多读 a.jsonl
})

test('a listing failure becomes an error result, not a throw', async () => {
  // $.fs.list 抛错 → { entries: [], error: string }
})
```

测试辅助函数（写在测试文件顶部）：
```ts
const head = (cwd: string, text: string) => JSON.stringify({ type: 'user', cwd, message: { role: 'user', content: text } })
const tail = (ts: string) => JSON.stringify({ type: 'user', timestamp: ts, message: { role: 'user', content: '最后' } })
```

`fakeHost(files, mtimes)` 的约定：从 `files` 的路径推导每个父目录的 `kind: 'dir'` 项；文件项 `size` 为内容的 UTF-8 字节数、`mtimeMs` 取 `mtimes[path] ?? 0`；`fs.list` 返回该目录的直接子项；`fs.read` 按 `{ offset, length }` 对内容切片；`fs.stat` 返回文件的 size/mtime；`store` 用 `Map`；`env.get('USERPROFILE')` 返回 `C:\home`。统计 `fs.read` 的调用路径用于缓存断言。

- [ ] **Step 2: 跑测试确认失败**

Run: `claude plugin test "D:\ClaudeCodeHistory"`
Expected: FAIL（`./scan` 不存在）。

- [ ] **Step 3: 实现 `projectsRoot`**

- `transcriptPath` 非空：取两次父目录（`C:\h\.claude\projects\P\x.jsonl` → `C:\h\.claude\projects`）。
- 否则用 `home` + `/<.claude>/<projects>`，分隔符按 `platform === 'windows' ? '\\' : '/'`。
- 都没有返回 `undefined`。

- [ ] **Step 4: 实现 `scanSessions`**

顺序：
1. `const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME'))`（两次字面量调用）。
2. `root = projectsRoot(options.currentTranscriptPath, home, options.platform)`；没有则返回 `{ entries: [], root: '', projectCount: 0, error: '找不到 ~/.claude/projects' }`。
3. `cache = await $.store.get('scan-v1')`，仅接受 `{ v: 1, entries: object }`。
4. 读 history：`historyPath = parentOf(root) + sep + 'history.jsonl'`；`stat`；读最后 min(size, 4 MiB) 字节；`parseHistory`；任何失败都用空 Map。
5. `$.fs.list(root)`；失败 → 返回 `error`。对每个 `kind === 'dir'` 的项目目录 `$.fs.list(dir)`；失败跳过该目录。
6. 对每个 `kind === 'file' && name.endsWith('.jsonl')`：
   - 缓存命中（`size` 与 `mtimeMs` 相同）→ 复用 `meta`；
   - 否则读头部 `min(65536, size)`、尾部 `min(32768, size)`（`offset = size - length`），`parseHead`/`parseTail`；
   - `id = name.slice(0, -'.jsonl'.length)`；
   - `buildEntry({ id, path, mtimeMs, sizeBytes, head, tail, history: historyMap.get(id) })`。
7. 按 `lastActivity` 降序，保留前 500。
8. 写回缓存：只保留本次存在的路径，`{ v: 1, entries: { [path]: { size, mtimeMs, meta } } }`；`meta` 为除 `id/path/mtimeMs/sizeBytes` 外的字段。缓存写失败忽略。
9. `projectCount = new Set(entries.map(e => e.cwd)).size`。
10. 返回 `{ entries, root, projectCount }`。

- [ ] **Step 5: 跑测试确认通过**

Run: `claude plugin test "D:\ClaudeCodeHistory"`
Expected: PASS。

- [ ] **Step 6: 提交**

```bash
git add hooks/scan.ts hooks/scan.test.ts
git commit -m "feat: scan all project session files with a store cache

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 4: 面板视图模型与无头摘要

**Files:**
- Create: `hooks/view.ts`
- Test: `hooks/view.test.ts`

**Interfaces:**
- Consumes: Task 2 的 `SessionEntry`、`visibleSessions`、`isSameProject`、`formatStamp`、`truncateCells`、`projectName`、`displayWidth`。
- Produces:
  - `export type PaneRow = { key: string; id: string; isCurrent: boolean; isCommandOnly: boolean; label: string }`
  - `export type PaneView = { header: string; rows: PaneRow[]; detail: string[]; total: number; projectCount: number }`
  - `export function buildPaneView(input: { entries: readonly SessionEntry[]; query: string; showCommandOnly: boolean; currentId: string; focusedId: string; currentTranscriptPath: string; platform: string; columns: number; nowMs: number }): PaneView`
  - `export function formatHeadlessSummary(entries: readonly SessionEntry[], projectCount: number, limit?: number): string`

- [ ] **Step 1: 写失败的测试**

```ts
test('buildPaneView renders rows, detail, and the Enter hint', () => {
  const entry = makeEntry({ id: 'a', cwd: 'D:\\work', title: '测试会话', lastUser: '最后问题', lastActivity: 1000 })
  const view = buildPaneView({
    entries: [entry], query: '', showCommandOnly: false, currentId: 'a', focusedId: 'a',
    currentTranscriptPath: 'D:\\work\\p\\cur.jsonl', platform: 'windows', columns: 80, nowMs: 1000,
  })
  expect(view.header).toBe('共 1 个会话 · 1 个项目')
  expect(view.rows[0].label).toContain('测试会话')
  expect(view.rows[0].isCurrent).toBe(true)
  expect(view.detail[1]).toContain('a')
  expect(view.detail[3]).toBe('Enter 原地切换')
})

test('a focused entry from another project says new window', () => {
  const entry = makeEntry({ id: 'b', cwd: 'C:\\other', title: '别的项目' })
  const view = buildPaneView({
    entries: [entry], query: '', showCommandOnly: false, currentId: 'a', focusedId: 'b',
    currentTranscriptPath: 'D:\\work\\p\\cur.jsonl', platform: 'windows', columns: 40, nowMs: 1000,
  })
  expect(view.detail[3]).toBe('Enter 新窗口打开')
})

test('the focused id falls back to the first row', () => {
  // focusedId: 'missing' → detail 取第一行
})

test('formatHeadlessSummary lists the newest sessions', () => {
  // 两行 → 文本包含 '共 2 个会话' 与第一个标题
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `claude plugin test "D:\ClaudeCodeHistory"`
Expected: FAIL。

- [ ] **Step 3: 实现**

`buildPaneView`：
- `rowsSource = visibleSessions(entries, { query, showCommandOnly })`。
- `focused = entries.find(e => e.id === focusedId) ?? rowsSource[0]`；若都没有，`detail = ['没有可显示的会话']`。
- 每行 `label`：`{●|空格} {formatStamp(lastActivity, nowMs)} {project} {title}`；`project` 截到 14 列，`title` 截到 `max(8, columns - displayWidth(prefix))`；整行再用 `truncateCells(..., columns)` 兜底。
- `header = 共 ${rowsSource.length} 个会话 · ${new Set(entries.map(e => e.cwd)).size} 个项目`。
- `detail` 4 行：`路径：${cwd}`、`会话：${id}`、`最后提问：${lastUser || '—'}`、`${isSameProject(focused.path, currentTranscriptPath, platform === 'windows') ? 'Enter 原地切换' : 'Enter 新窗口打开'}`；每行 `truncateCells(..., columns)`。
- `total = rowsSource.length`；`projectCount` 同上。
- `formatHeadlessSummary`：`共 N 个会话 · M 个项目`，换行后最多 `limit ?? 10` 行 `MM-DD HH:mm  project  title`（同样截断到 120 列）。

- [ ] **Step 4: 跑测试确认通过**

Run: `claude plugin test "D:\ClaudeCodeHistory"`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add hooks/view.ts hooks/view.test.ts
git commit -m "feat: build the pane view model and headless summary

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 5: 恢复 / 新窗口 / 剪贴板降级

**Files:**
- Create: `hooks/activate.ts`
- Create: `hooks/open-window.ps1`
- Test: `hooks/activate.test.ts`

**Interfaces:**
- Consumes: Task 2 的 `isSameProject`。
- Produces:
  - `export type ActivateTarget = { id: string; path: string; cwd: string }`
  - `export type ActivateResult = 'current' | 'switched' | 'opened-window' | 'copied'`
  - `export type ActivateHost = { command: { run(input: { command: string; args?: string }): Promise<unknown> }; session: { id(): Promise<string> }; process: { run(argv: readonly string[], init?: { cwd?: string; timeoutMs?: number }): Promise<{ exitCode: number }> }; ui: { copy(input: { text: string }): Promise<unknown> }; clock: { sleep(ms: number): Promise<void> } }`
  - `export function resumeCommand(cwd: string, id: string, platform: string): string`
  - `export async function activateSession($: ActivateHost, target: ActivateTarget, options: { currentTranscriptPath: string; platform: string; pluginRoot: string }): Promise<ActivateResult>`

- [ ] **Step 1: 写失败的测试**

用假 host（记录调用顺序）：

```ts
test('the current session is a no-op', async () => { /* session.id() === target.id → 'current'，command.run 未被调用 */ })

test('a same-project session resumes in place once the id changes', async () => {
  // command.run 被调用 { command: 'resume', args: 'a' }；session.id 第 3 次返回 'a' → 'switched'
})

test('a cross-project session never calls /resume and opens a window', async () => {
  // target.path 在 C:\other\...，current 在 D:\work\...；command.run 未调用；process.run 收到 powershell 参数含 cwd 与 id；exitCode 0 → 'opened-window'
})

test('a failed or timed-out resume falls back to a window, then to the clipboard', async () => {
  // 同项目但 id 一直不变 → process.run exitCode 1 → ui.copy 收到 resumeCommand(...) → 'copied'
})

test('resumeCommand quotes the directory', () => {
  expect(resumeCommand('D:\\My Work', 'a', 'windows')).toBe("Set-Location -LiteralPath 'D:\\My Work'; claude --resume a")
  expect(resumeCommand("/tmp/it's", 'a', 'linux')).toBe("cd '/tmp/it'\\''s' && claude --resume a")
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `claude plugin test "D:\ClaudeCodeHistory"`
Expected: FAIL。

- [ ] **Step 3: 实现 `activateSession`**

1. `if (target.id === await $.session.id()) return 'current'`。
2. `same = isSameProject(target.path, options.currentTranscriptPath, options.platform === 'windows')`。
3. 若 `same`：`try { await $.command.run({ command: 'resume', args: target.id }) } catch {}`；然后 10 次循环：`if (await $.session.id() === target.id) return 'switched'`；`await $.clock.sleep(300)`（最后一次不 sleep）。超时继续。
4. 若 `options.platform === 'windows'`：`try { const r = await $.process.run(['powershell.exe','-NoProfile','-ExecutionPolicy','Bypass','-File', `${options.pluginRoot}/hooks/open-window.ps1`, target.cwd, target.id], { cwd: target.cwd, timeoutMs: 15000 }); if (r.exitCode === 0) return 'opened-window' } catch {}`。
5. `await $.ui.copy({ text: resumeCommand(target.cwd, target.id, options.platform) })`；返回 `'copied'`。

`resumeCommand`：Windows 用 `Set-Location -LiteralPath '<cwd>'`（单引号内 `'` 翻倍）+ `; claude --resume <id>`；其他平台用 `cd '<cwd>'`（单引号转义为 `'\''`）+ ` && claude --resume <id>`。

- [ ] **Step 4: 写 `open-window.ps1`**

```powershell
param([Parameter(Mandatory=$true)][string]$Cwd, [Parameter(Mandatory=$true)][string]$Id)
try {
  $cmd = Get-Command claude -ErrorAction Stop
  Start-Process -FilePath $cmd.Source -ArgumentList '--resume', $Id -WorkingDirectory $Cwd
  exit 0
} catch {
  exit 1
}
```

- [ ] **Step 5: 跑测试确认通过**

Run: `claude plugin test "D:\ClaudeCodeHistory"`
Expected: PASS。

- [ ] **Step 6: 提交**

```bash
git add hooks/activate.ts hooks/activate.test.ts hooks/open-window.ps1
git commit -m "feat: resume same-project sessions and open others in a new window

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 6: 注册 `/history`、绘制面板、接线

**Files:**
- Modify: `hooks/register.tsx`
- Modify: `hooks/sessions.ts`（若需要共享 `oneLine`，导出它）
- Test: `hooks/register.test.tsx`（挂载冒烟）

**Interfaces:**
- Consumes: Task 3 `scanSessions`；Task 4 `buildPaneView`、`formatHeadlessSummary`；Task 5 `activateSession`；Task 1/2 类型与格式化。
- Produces: 命令 `/history`；pane `history`；`ui.focus` 跟踪；`f`/`a`/`r` 动作。

- [ ] **Step 1: 写失败的挂载测试**

```tsx
test('the pane renders a session row and its detail', async ($, on) => {
  const entry = { id: 'a', path: 'D:\\work\\p\\a.jsonl', cwd: 'D:\\work', project: 'work', title: '测试会话', isCommandOnly: false, lastUser: '最后问题', lastActivity: 1000, mtimeMs: 1000, sizeBytes: 10 }
  on('state.get', ($, e) => {
    const seeded = {
      sessions: { shape: 'sessions-v1', value: [entry] },
      context: { shape: 'context-v1', value: { currentId: 'a', transcriptPath: 'D:\\work\\p\\a.jsonl', platform: 'windows' } },
      filter: '', focusedId: 'a', isFilterFocused: false, isShowingAll: false, status: 'ready', message: '',
    }
    return { value: { value: seeded[e.key], version: 1 } }
  })
  const ui = await $.ui.mount({
    plugin: 'session-history', component: 'Pane', requestId: 'history', surface: 'terminal',
    props: { title: '会话历史', isFocused: true, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} },
  })
  expect((await ui.find({ type: 'Text', text: /测试会话/ }))?.text).toContain('测试会话')
  expect((await ui.find({ type: 'Text', text: /Enter 原地切换/ }))?.text).toContain('Enter 原地切换')
  await ui.unmount()
})

test('an empty list says so', async ($, on) => { /* 无 sessions → 找到「没有找到会话」 */ })
```

- [ ] **Step 2: 跑测试确认失败**

Run: `claude plugin test "D:\ClaudeCodeHistory"`
Expected: FAIL（无 render hook）。

- [ ] **Step 3: 实现状态与刷新**

在 `register.tsx`：
- 用 `atom` 声明 8 个值（键与 shape 见 Global Constraints）；`status` 初始 `'idle'`。
- `async function refresh($)`: `info = await $.session.info()`；`result = await scanSessions($, { currentTranscriptPath: info.transcriptPath, platform: info.platform ?? 'unknown' })`；写入 `sessions`、`context`（`{ currentId: await $.session.id(), transcriptPath: info.transcriptPath, platform: info.platform ?? 'unknown' }`）、`message`（`result.error ?? ''`）、`status`（error/ready）；若 `focusedId` 不在结果里，设为第一条的 id。
- `session.start`：注册命令；从 `$.store.get('show-command-only')` 恢复 `isShowingAll`；`return next(e)`。

- [ ] **Step 4: 实现 `command.run`**

```ts
on('command.run', { command: 'history' }, async $ => {
  const result = await refresh($)
  const surfaces = await $.session.surfaces()
  if (surfaces.length === 0) return { text: formatHeadlessSummary(result.entries, result.projectCount) }
  const opened = await $.ui.open({ id: 'history', title: '会话历史', focus: true, closeOnEscape: true, rows: 20 })
  if (!opened.isPlaced) return { text: formatHeadlessSummary(result.entries, result.projectCount) + `\n（面板未显示：${opened.reason}）` }
  return {}
})
```

- [ ] **Step 5: 实现 Pane 渲染与焦点**

- `ui.render` matcher `{ component: 'Pane', requestId: 'history' }`：并行 `read` 8 个值；`view = buildPaneView({ entries, query: filter, showCommandOnly: isShowingAll, currentId: context.currentId, focusedId, currentTranscriptPath: context.transcriptPath, platform: context.platform, columns: e.props.bodyColumns, nowMs: Date.now() })`；用 `$.ui.resolve(e)` 的 `Box/Text/Button/Input` 画：
  - header Text；
  - `<Input key="filter" label="筛选" value={filter} placeholder="输入关键字筛选（标题 / 项目 / ID）" onInput={v => void update($, filter, () => v)} onSubmit={() => focusFirst($, view)} />`；列表为空时 `autoFocus`。
  - 每行 `<Button key={row.key} plain autoFocus={i === 0 || undefined} onPress={() => void pick($, entryOf(row.id))}>`，children 包含字符串与 `<Text>`；标题文字放在 `<Text>` 里以便测试查找。
  - 详情 4 行 `<Text>`；无会话时显示「没有找到会话」；`status === 'scanning'` 时显示「正在扫描…」；`message` 非空时显示它。
  - 底部动作：`<Button key="act:filter" hotkey="f" onPress={...}>筛选</Button>`、`<Button key="act:all" hotkey="a" ...>`（文案随状态）、`<Button key="act:refresh" hotkey="r" ...>刷新</Button>`；action 开头 `if (await read($, isFilterFocused)) return`。
  - 提示行：`↑↓ 选择 · Enter 恢复 · f 筛选 · a 空会话 · r 刷新 · Esc 关闭`。
  - 所有文本用 `truncateCells(..., e.props.bodyColumns)` 兜底。
- `ui.focus` matcher `{ requestId: 'history' }`：`const key = e.element`；若 `key?.startsWith('s:')` 写 `focusedId`；写 `isFilterFocused = key === 'filter'`；`return next(e)`。
- `pick($, entry)`：`await $.ui.close({ id: 'history' })`；`const context = await read($, contextAtom)`；`const r = await activateSession($, { id: entry.id, path: entry.path, cwd: entry.cwd }, { currentTranscriptPath: context.transcriptPath, platform: context.platform, pluginRoot: $.plugin.root })`；按结果 toast：`current` → 「已经是当前会话」、`opened-window` → 「已在新窗口打开」、`copied` → 「无法打开新窗口，命令已复制」；`switched` 不 toast。
- `toggleAll($)`：读当前值取反、写 `isShowingAll`、`$.store.set('show-command-only', next)`。
- `focusFirst($, view)`：`view.rows[0]` 存在时 `$.ui.focus({ requestId: 'history', key: view.rows[0].key })`，否则聚焦 `filter`。

- [ ] **Step 6: 跑测试确认通过**

Run: `claude plugin test "D:\ClaudeCodeHistory"`
Expected: PASS（两个挂载测试）。

- [ ] **Step 7: 提交**

```bash
git add hooks/register.tsx hooks/register.test.tsx types
git commit -m "feat: register /history and draw the session pane

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 7: README、校验与手工验收

**Files:**
- Create: `README.md`
- Modify: `hooks/register.tsx`（只修验收发现的问题）
- Modify: `docs/superpowers/specs/2026-11-28-claude-history-design.md`（若实现偏离，记录最终行为）

- [ ] **Step 1: 写 README**

中文，包含：功能、快捷健（`↑↓`、Enter、`f`、`a`、`r`、Esc）、同项目/跨项目行为、限制（只列本机会话；跨项目要新窗口；新窗口仅 Windows；目标 2.1.332+）、安装（开发 `claude --plugin-dir "D:\ClaudeCodeHistory"`；日常先征得同意后 `claude plugin marketplace add "D:\ClaudeCodeHistory"` + `claude plugin install session-history@bhr-mods`；改代码后 `/reload-plugins`）、隐私（只读本地、不联网）。

- [ ] **Step 2: 跑完整校验**

Run: `claude plugin validate "D:\ClaudeCodeHistory"`
Expected: 无 refusal。

Run: `claude plugin test "D:\ClaudeCodeHistory"`
Expected: 全部 PASS。

- [ ] **Step 3: 手工验收**

在 `claude --plugin-dir "D:\ClaudeCodeHistory"` 的交互会话里：
- `/history` 打开面板；上下键跨行移动并自动滚动；
- `f` 聚焦筛选框，输入中文/项目名/ID 能筛；Enter 回到第一行；
- `a` 显示/隐藏只有命令的会话；`r` 重新扫描；
- 选中**同项目**会话按 Enter：会话切换（标题/历史变化）；
- 选中**其他项目**会话按 Enter：新终端窗口打开该会话；
- 选中当前会话：toast「已经是当前会话」；
- Esc 关闭面板；
- 临时把 `hooks/open-window.ps1` 改名后，跨项目 Enter 应 toast「无法打开新窗口，命令已复制」（验收后改回）；该降级也已由 `activate.test.ts` 覆盖。

- [ ] **Step 4: 提交**

```bash
git add README.md hooks docs
git commit -m "docs: usage, install, and acceptance notes

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

## Self-Review

- **Spec coverage:** 列表（Task 3/4/6）、上下键（Task 6）、筛选（Task 4/6）、空会话开关（Task 2/6）、同项目原地/跨项目新窗口（Task 5/6）、缓存（Task 3）、只读与隐私（Task 3/7）、安装（Task 7）。
- **Type consistency:** `SessionEntry` 只在 `types/index.d.ts` 定义；`buildPaneView` 的 `PaneRow.key` 与 `ui.focus` 使用的 `s:<id>` 一致；`ActivateHost` 与 `Engine` 结构兼容；`scanSessions` 的 `ScanOptions.platform` 与 `info.platform` 取值一致。
- **Review Focus tests:** 同/跨项目（Task 2/5）、损坏 JSONL（Task 1/3）、命令会话（Task 1/2）、中文宽度（Task 2/4）、恢复失败降级（Task 5）。
