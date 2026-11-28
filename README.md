# session-history

给 Claude Code 用的 `/history` 插件：跨本机**所有项目**浏览会话历史，用上下键选择，同项目会话在当前窗口切换，其他项目会话在新终端窗口打开。

## 使用

- `/history` 打开「会话历史」面板。
- `↑` / `↓` 在会话之间移动；列表会自动滚动。
- `Enter`：同项目会话 → 当前窗口原地切换；其他项目会话 → 在新终端窗口运行 `claude --resume <id>`。
- `f` 聚焦筛选框，输入标题 / 项目路径 / 会话 ID 的关键字；`Enter` 回到第一行。
- `a` 显示或隐藏只有命令、没有真实提问的会话。
- `r` 重新扫描；`Esc` 关闭面板。

列表按最后活动时间倒序，显示时间、项目、标题；底部显示选中会话的完整路径、ID、最后一条提问，以及按 Enter 会走哪条路。

## 安装

开发时只对当前会话生效：

```bash
claude --plugin-dir "D:\ClaudeCodeHistory"
```

日常使用（会写入插件配置，执行前请确认）：

```bash
claude plugin marketplace add "D:\ClaudeCodeHistory"
claude plugin install session-history@bhr-mods
```

安装后改代码，用 `/reload-plugins` 重新加载。

## 限制

- 只列本机 `~/.claude/projects` 下的本地会话；云会话、远程机器上的会话不在列表里。
- Claude Code 的斜杠命令 `/resume <id>` 只在**当前项目目录**内有效，所以跨项目会话不能原地切换，只能在新窗口打开。
- 新窗口依赖 Windows 的 `powershell.exe` 和 PATH 上的 `claude`；脚本启动后会等 1.5 秒确认进程没有立刻退出。启动失败、或终端连的是远程会话时，会把 `Set-Location -LiteralPath '<目录>'; claude --resume <id>` 复制到剪贴板；复制也失败时直接显示完整命令并提供调试日志，不会假称已复制。非 Windows 平台直接走剪贴板降级。
- 目标 Claude Code 2.1.332+；插件使用的 mods / function hooks API 仍是早期访问，升级后可能需要适配。
- 目录扫描结果缓存在插件自己的 `$.store` 中，按文件大小和修改时间失效。

## 隐私

只读取本机的 `~/.claude/projects/**/*.jsonl` 和 `~/.claude/history.jsonl`；不联网，不把会话内容发送给模型或任何外部服务。
