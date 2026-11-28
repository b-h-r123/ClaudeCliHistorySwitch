# 设计：跨工作区的 Claude Code 会话历史插件（`/history`）

日期：2026-11-28
状态：已批准（2026-11-28）。跨项目恢复按实测结果改为「新终端窗口打开」，见 §6.6。

## 1. 目的与背景

内置 `/resume` 只列出**当前工作区**的会话，信息也很简略。用户希望在任何工作区输入 `/history`，就能看到**本机所有项目**的会话，用上下键在不同的会话记录之间移动，选中后直接回到那个会话。

代码放在 `D:\ClaudeCodeHistory`，用 git 管理。

已核实的事实（Claude Code 2.1.332）：

- 插件（mods / function hooks）API 可以在终端里打开一个可聚焦的 pane，里面可以用 `Button`、`Input`、`Select`；聚焦的 pane 里 **Tab / 上下键会在按钮之间移动**，Enter 触发按钮，Esc 关闭。
- 内置斜杠命令 `/resume <完整会话 ID>` 会**直接切换到该会话**，不打开选择器（源码已核对：`/resume` 的 `argumentHint` 是 `[session ID or search term]`，完整 ID 命中时直接 resume）。
- 插件里没有 `$.session.resume` / `$.session.switch`。文档化的路线是 `$.command.run({ command: "resume", args: "<完整 ID>" })`：它像用户亲手输入一样排队执行，最终在原进程内替换 transcript。但**只对当前项目目录内的会话有效**（见下条实测）。
- 实测（2026-11-28）：在 `C:\Users\Bhr` 的交互会话里输入 `/resume 326df0da-5eb9-405f-8bbb-3cd321dbc947`（来自 `D:\dotNet开发作业`），提示会话不存在；同一个 ID 在外部 PowerShell 用 `claude --resume 326df0da-5eb9-405f-8bbb-3cd321dbc947` 可以直接进入。结论：**斜杠命令的会话查找按当前项目目录范围**，跨项目不能原地切换。
- 因此：同项目会话在原窗口切换；其他项目会话在新终端窗口里用 `claude --resume <id>` 打开。
- 会话文件在 `~/.claude/projects/<编码后的项目目录>/<session-id>.jsonl`。项目目录里的 `.session_cache.json` **已过时**（本机只有 6–7 月的旧条目，当前会话一条都没有），不能作为数据源。
- mods API 标记为 early access，可能随版本变化。

## 2. 目标 / 非目标

**目标**

- 任意会话里输入 `/history`，打开一个面板，列出本机全部本地会话（跨所有项目）。
- 列表按最后活动时间倒序；每行显示：时间、项目、标题（首条真实提问）。
- 上下键移动焦点；焦点所在会话显示一小块详情（完整路径、会话 ID、最后提问）。
- Enter：同项目会话在当前窗口原地切换；其他项目会话在新终端窗口打开。
- 支持输入关键字筛选（标题 / 项目路径 / 会话 ID）。
- 仅命令、没有真实提问的会话默认隐藏，可一键显示。
- 会话数据按文件 mtime + 大小缓存，避免每次全量解析。

**非目标**

- 云会话、远程会话、其他机器上的会话（本机 `~/.claude/projects` 之外的一律不处理）。
- 删除、重命名、导出会话；编辑 transcript。
- 预览完整对话内容（只显示最后一条提问的摘要）。
- 替代内置 `/resume` 或修改它的界面。

## 3. 约束

- 插件运行环境没有 Node/DOM，只有 `$` 和标准 JS；文件只能通过 `$.fs` 读写。
- `$.fs.read` 单次最多 4 MiB，所以大文件按头/尾分块读取，不整文件读。
- `$.command.run` 在会话空闲时排队执行；不能在 `session.start` 或 `command.run` 钩子里同步等它。
- 终端 pane 的绘制宽度用 `e.props.bodyColumns`，不要假设终端宽度。
- 已核对 2.1.332 源码：聚焦 pane 的上下键调用的是焦点环移动（`pane:scrollUp/scrollDown`），不是滚动正文；内容超出时面板会把焦点元素滚进视野。按钮列表不需要自己做窗口化或分页。
- 恢复依赖内置 `/resume` 支持完整 ID；不支持的版本会降级（见 §7）。

## 4. 方案对比

1. **函数钩子模组 + 可聚焦 pane（选定）**：唯一能在 REPL 内提供按键导航和原地恢复的形态。
2. 经典 markdown 斜杠命令输出表格：没有键盘导航，无法满足核心交互；否决。
3. 独立 TUI（Node/Ink）+ shell 别名：能导航，但不在 `/history` 里，且要求用户离开 Claude Code；否决。

## 5. 文件布局（仓库根 = 插件根）

```
.claude-plugin/plugin.json        # name: session-history, version 0.1.0
.claude-plugin/marketplace.json   # 以本仓库为 marketplace，source: "./"
hooks/hooks.json                  # modules: ["./register.tsx"]
hooks/register.tsx                # 注册命令、扫描、面板渲染、按键处理
hooks/sessions.ts                 # 纯函数：解析头/尾、标题、筛选、格式化
hooks/sessions.test.ts            # 单元测试
types/index.d.ts                  # $.state 的类型契约
docs/superpowers/specs/...        # 本文档
README.md                         # 安装与使用
.gitignore
```

不引入任何第三方依赖。

## 6. 设计与行为

### 6.1 命令与面板

- `session.start` 时 `$.command.register({ name: "history", description: "浏览所有项目的会话历史" })`。
- `command.run` 对 `{ command: "history" }`：
  1. 扫描/刷新会话列表；
  2. `$.ui.open({ id: "history", title: "会话历史", focus: true, closeOnEscape: true, rows: 20 })`；
  3. `command.run` 返回 `{}`（不往 transcript 写行）。
- 再次执行 `/history` 时若面板已开，只刷新数据并保持焦点。

### 6.2 数据扫描

根目录：由 `$.session.info().transcriptPath` 取 `<root>/<project>/<id>.jsonl`，其祖父目录即 `~/.claude/projects`；`transcriptPath` 为空时用 `$.env.get("USERPROFILE")`（Windows）/ `$.env.get("HOME")` 拼 `.claude/projects`。

对每个 `<root>/*/*.jsonl`：

- `$.fs.stat` 拿 `size`、`mtimeMs`。
- 读头部 `min(64 KiB, size)`：取第一个 `cwd`；取第一条真实用户文本；跳过 `isMeta`、`isSidechain`、以 `<local-command-` / `<command-` 开头的行；支持 content 为字符串或 text block 数组。
- 若有 `type:"summary"` 记录，优先作为标题。
- 读尾部 `min(32 KiB, size)`：取最后一条带 `timestamp` 的合法 JSON 行作为 `lastActivity`（取不到时用 `mtimeMs`）；同时反向找最后一条真实用户提问作为 `lastUser`（可能找不到）。
- 读 `~/.claude/history.jsonl`（一次性，最多 4 MiB）建立每个会话的提问索引：第一条非斜杠命令的 `display`、最后一条非斜杠命令的 `display`、第一条任意 `display`。
- 标题：JSONL 头部的第一条真实提问 → history 的第一条非命令提问 → 「（空会话）」。命令会话的标题用第一条命令，但标记为命令会话并在列表中 dim。
- `lastUser`：JSONL 尾部找到的最后一条真实提问 → history 的最后一条非命令提问 → 空字符串（详情区显示「—」）。
- `isCommandOnly = JSONL 头部没有真实提问 且 history 索引里没有非命令提问`。
- 会话条目：

```ts
type SessionEntry = {
  id: string
  path: string
  cwd: string
  project: string        // cwd 的最后一段
  title: string
  isCommandOnly: boolean // 没有真实用户提问
  lastUser: string       // 最后一条真实提问摘要（尾部解析或 history.jsonl 回退）
  lastActivity: number   // ms
  mtimeMs: number
  sizeBytes: number
}
```

- 排除：当前会话自身（用 `$.session.id()` 比对，标记为当前，见 6.4）。子代理 transcript 不是单独文件，无需处理。
- 按 `lastActivity` 倒序。总量上限：筛选前最多保留 500 个，避免极端情况拖慢绘制；超出时底部提示用筛选缩小范围。

### 6.3 缓存

用 `$.store` 的 `history-scan-v1`：`{ [path]: { size, mtimeMs, meta } }`。扫描时若 `size` 与 `mtimeMs` 都未变，直接复用 `meta`；否则重新解析并写回。`$.store` 跨会话保留，加速日常打开。

### 6.4 面板内容

自上而下：

1. 标题行：`共 N 个会话 · M 个项目`（N 为筛选后的数量）。
2. 筛选输入框：`key="filter"`，平时不 `autoFocus`；列表为空时 `autoFocus` 到筛选框。placeholder「输入关键字筛选（标题 / 项目 / ID）」，`onInput` 更新筛选状态；`onSubmit`（Enter）把焦点移到第一行会话，不恢复。
3. 会话列表：第一行带 `autoFocus`。每行一个 `Button`（`plain`，`key="s:<session-id>"`），子元素为字符串和 `Text`：
   - 相对时间（`<1 小时`「N 分钟前」，`<24 小时`「N 小时前」，否则 `MM-DD HH:mm`）；
   - 项目名；
   - 标题（按 `bodyColumns` 截断）；
   - 当前会话加 `●`，命令会话 dim。
   上下键由引擎在按钮间移动焦点并自动滚动到可见位置，末尾回绕；不需要分页或自己窗口化。
4. 详情区：跟随焦点，固定 4 行——完整 `cwd`、`id`、`lastUser` 摘要（为空显示「—」）、Enter 行为提示（同项目「Enter 原地切换」/ 跨项目「Enter 新窗口打开」）。
5. 底部操作行：`[筛选 f]`、`[显示/隐藏空会话 a]`、`[刷新 r]`。热键只在焦点不在筛选框时生效（handler 先检查 `focusedKey === "filter"` 并直接返回，避免边打字边触发）。
6. 快捷键提示：`↑↓ 选择 · Enter 恢复 · Esc 关闭`。

焦点跟踪：监听 `ui.focus` 事件，把 `e.element` 写入状态；`s:<id>` 更新详情，`filter` / 操作按钮保留上一个会话。筛选改变后若当前焦点所在行消失，把焦点移到第一行。

### 6.5 筛选、排序、空会话

- 筛选：不区分大小写的子串匹配；空格分隔多个词时全部命中（AND）；匹配标题、完整 `cwd`、会话 ID。
- 排序：始终按最后活动时间倒序，筛选不改变相对顺序。
- 空会话：`isCommandOnly` 默认不显示；`a` 切换，偏好存入 `$.store`（记住下次）。
- 首次打开（面板当时未开）时筛选条件重置为空，保证可预测；面板已开时再次 `/history` 只刷新，保留筛选与焦点。

### 6.6 选择会话后的行为

先判断目标会话是否属于当前项目：比较目标 JSONL 的父目录与 `$.session.info().transcriptPath` 的父目录（同一个 `<编码项目>` 目录才算同项目）。`transcriptPath` 为空时一律按跨项目处理。

**当前项目内**

1. 若选中的是当前会话：关闭面板，`$.ui.toast("已经是当前会话")`。
2. 否则关闭面板，提交 `$.command.run({ command: "resume", args: session.id })`。
3. 最多 3 秒内每 300 ms 读一次 `$.session.id()`，变成目标 ID 即成功。成功时插件通常已经随会话切换重载，等待链自然结束。
4. 命令报错或 3 秒后 ID 未变 → 转「其他项目」的新窗口路径。

**其他项目**

1. 关闭面板。
2. 若 `info.isWorkspaceRemote` 或 `info.isHosted` 为真，跳过新窗口，直接走第 4 条（窗口不在用户屏幕上，不能声称已打开）。
3. Windows 上在目标 `cwd` 打开一个新终端窗口运行 `claude --resume <id>`：用 `$.process.run` 执行
   `powershell.exe -NoProfile -ExecutionPolicy Bypass -File <pluginRoot>/hooks/open-window.ps1 <cwd> <id>`，argv 数组传递、不经过 shell。脚本用 `Get-Command claude` 解析可执行文件，`Start-Process -PassThru` 启动后等待 1.5 秒；子进程已经退出则返回非零（快速失败，例如会话不存在或 CLI 无法启动）。其他平台不猜测终端模拟器，直接走第 4 条（README 说明）。
4. 成功（脚本退出码 0）→ `$.ui.toast("已在新窗口启动")`。
5. 启动失败 → 用 `$.ui.copy({ text, surface })` 把命令复制到用户按下的 surface（Windows：`Set-Location -LiteralPath '<cwd>'; claude --resume <id>`；其他平台：`cd '<cwd>' && claude --resume <id>`）。`isCopied` 为真 → toast「无法打开新窗口，命令已复制」；为假 → `copy-failed`，`$.ui.log(command)` 并 toast「无法复制，请手动运行：<command>」，不声称已复制。

**不**跨项目调用 `/resume`，避免在 transcript 里留下 “Session ... not found”。详情区提示这一行按 Enter 会走哪条路（「Enter 原地切换」/「Enter 新窗口打开」）。

注意：`$.command.run` 会等到会话空闲；此时不应再有任何等待它完成的钩子。校验用的定时器在插件重载时会停止，因此成功切换不会误报失败。

### 6.7 刷新

`r` 热键再次扫描（忽略缓存中未变化的文件，本身已很快），更新列表；焦点尽量保持在原会话上（找不到则回到第一行）。

### 6.8 错误与降级

- 读不到根目录 / 无会话：面板显示「没有找到会话」和根目录路径。
- 单个 JSONL 解析失败：跳过该文件，不阻塞其它会话。
- 读文件被拒绝：该条 `title` 记为「（无法读取）」，仍可尝试恢复。
- 终端连的是远程会话：列表照常显示本机会话；恢复时提示内置 `/resume` 拒绝。
- 非终端 surface（desktop / vscode）：同一棵树；不依赖 `Client`，保证基本可用。

### 6.9 隐私

- 只读本机 `~/.claude/projects` 与 `~/.claude/history.jsonl`。
- 不联网、不把 transcript 发给模型；只向状态/缓存写入路径与元数据。
- 不上传任何内容。

## 7. 测试

- 单元测试（`hooks/sessions.test.ts`）：
  - 头部解析：字符串/数组 content、`isMeta`、`isSidechain`、本地命令过滤、`cwd` 提取、`summary` 优先。
  - 尾部解析：最后时间戳、最后一条真实提问、被截断的首行、非法 JSON 跳过。
  - 标题回退：history.jsonl 的第一条非命令提问、命令会话、空会话。
  - `lastUser` 回退：尾部没有时用 history 的最后一条非命令提问，再没有为空。
  - 筛选：多词 AND、大小写、项目路径、ID。
  - 排序与「当前会话」标记。
  - 同项目判断：目标与当前 transcript 的父目录相同才算同项目；`transcriptPath` 为空时算跨项目。
- 组件测试：通过 `ui.mount` 挂载 Pane，断言行数、空状态、筛选后重绘、按钮 key。
- `claude plugin test <folder>` 与 `claude plugin validate <folder>` 必须通过。
- 手工验收：`claude --plugin-dir D:\ClaudeCodeHistory` 启动，跑 `/history`，上下键、筛选、Enter 恢复、Esc 关闭。

## 8. 安装与版本控制

- 开发：`claude --plugin-dir D:\ClaudeCodeHistory`（仅该会话生效）。
- 日常：把仓库作为文件夹 marketplace 加入并安装（改配置前先征得用户同意）：
  - `claude plugin marketplace add D:\ClaudeCodeHistory`
  - `claude plugin install session-history@bhr-mods`
  - 改代码后 `/reload-plugins`。
- git：仓库根即 `D:\ClaudeCodeHistory`；先提交设计文档，随后按「脚手架 + 数据层」「UI + 恢复」「测试 + README」分阶段提交。
- 提交信息末尾带 `Co-Authored-By: Claude Code <noreply@anthropic.com>`。

## 9. 留给实现者的决定

- 每行截断的具体列宽算法（含中文双宽字符）；窄终端下隐藏哪些字段。
- `rows` 的最终取值与详情区高度分配。
- 缓存结构是否需要版本迁移；极端会话数下的绘制性能。
- 组件测试能覆盖到什么程度（若测试工具无法 mock `$.fs`，则以纯函数测试 + 手工验收为主）。
- Windows 上新窗口命令的实测（`Start-Process` 是否真的开新窗口、子进程能否找到 `claude`）；失败时的兜底文案。
