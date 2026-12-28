# ZCode 移植说明（oh-my-zcode）

本仓库是 oh-my-opencode-slim 的 ZCode 移植版插件的独立仓库。本文记录移植映射、交付物与验证方式。

上游基线：v3.0.6（2026-10-30 同步）。2026-12-28 对照 npm `latest` v3.0.11 做了一次选择性同步，只移植宿主无关的编排规则与技能状态处理；OpenCode 2.6+ 原生子智能体适配、council、presets 等上游专属机制不移植。

## 交付物结构

```
.
├── marketplace.json              # 本地市场清单（添加市场时指向本仓库根目录）
└── oh-my-zcode/                  # 插件根
    ├── .zcode-plugin/plugin.json # 清单：agents/skills/commands/hooks/mcpServers
    ├── .mcp.json                 # context7 + gh_grep（http 远程 MCP）
    ├── agents/                   # 5 个自定义子智能体（fixer/designer/librarian/oracle/observer）
    ├── skills/                   # 8 个技能
    ├── commands/                 # loop/deepwork/reflect/interview
    └── hooks/
        ├── hooks.json            # 仅 SessionStart
        ├── inject-orchestrator.mjs
        └── orchestrator-protocol.md
```

## 架构映射

| OpenCode 原语 | ZCode 方案 |
|---|---|
| orchestrator 默认 agent + system prompt 注入 | 主 Agent + SessionStart hook `additionalContext`（注入 `hooks/orchestrator-protocol.md`） |
| explorer agent | 内置 Explore 子智能体（零配置复用） |
| task() 后台子代理 + Background Job Board + wake scheduler | 原生后台子智能体（恒后台，跑完自动回主对话；默认 schema 无 `run_in_background`） |
| task_result / task_status | 后台完成通知自动回灌；不主动轮询 |
| task_cancel | TaskStop(task_id) |
| task_message / task_revive | 原生 `SendMessage`（`delivery: queued / steered / resumed_background`） |
| wait_for_user | 放弃；协议纪律替代 |
| per-agent 权限塑形（permission map） | agents/*.md frontmatter `tools` 白名单（空数组＝继承全部，故零工具用非空白名单） |
| skill 可见性过滤 | 子智能体自定义 `tools` 后失去全部技能；再用 frontmatter `skills: [name]` 显式放行（designer 已放行官方 `design` 技能） |
| council 动态席位（council-agents.ts） | 不移植。合成器零工具、不派席位，只是把主 Agent 已经拿到的文本重排一遍；其真实价值（多视角并行）由主 Agent 直接派车道 + 协议 Independent Corroboration 一节承担。本机历史 0 次调用（0.1.8 决策） |
| /loop /deepwork /reflect /interview 运行时命令 hook | commands/*.md（$ARGUMENTS 模板，无运行时 handler）。其中 /loop 为新增而非移植：上游明确不打包 loop harness |
| interview Web dashboard/HTTP server/事件监听 | 纯对话式：每轮 Write 更新 `.oh-my-zcode/interview/<title>.md` |
| reflect SQLite 会话考古 | ZCode 日志（`~/.zcode/cli/log/zcode-<date>.jsonl`，逐事件带 sessionId/toolName/modelId，无工作目录）+ DB `session.directory` + 当前会话 |
| context7 / gh_grep MCP 装配 | `.mcp.json`（服务名自动命名空间 `plugin:oh-my-zcode:<name>`;工具名 `mcp__<server>__<tool>`,server 段做 `[^A-Za-z0-9_-]` -> `_` 清洗,故 context7 实为 `mcp__plugin_oh-my-zcode_context7__*`） |
| smartfetch / ast-grep 工具 | 未移植（ZCode 原生 WebFetch + Bash `grep` 覆盖主干；后续可包 stdio MCP） |
| codemap skill | 改用 ZCode 内置仓库 Wiki |
| worktree 并行车道（OMO 手工协议） | Desktop 原生 worktree 任务（composer 开关 / fork-to-worktree，会话 cwd 即车道）；CLI 无 worktree 工具，回退手工 `git worktree` + 绝对路径 |
| design 能力（HTML 设计稿/原型/deck） | 接入 ZCode 官方 `design` 插件：designer 加载 `design` 技能，按其 `design-system/<name>.md` 与 `design-lint.mjs` 门禁交付 |
| multiplexer / companion / TUI / 模型回退链 / 缓存安全注入 | 不适用 |

## 改写规则（从 src/ 移植内容时统一执行）

- `@explorer` → `Explore 子智能体`；`@fixer/@designer/@librarian/@oracle/@observer` → 去 @ 同名子智能体
- `task(...)` → `Agent(subagent_type:...)`，不要写 `run_in_background`（0.18.4 默认 `subagents.alwaysBackground` 开，Agent schema 无此参数；仅 `agentAlwaysBackgroundEnabled=false` 或 workflow_child 才有）；`task_result/task_status` → 后台完成通知
- `wait_for_user` 段落删除或改为“结束回合等待”；`task_message` / `task_revive` 改为 `SendMessage`
- `OpenCode` → `ZCode`；`oh-my-opencode-slim` → `oh-my-zcode`
- 状态目录 `.opencode/loop-history`、`.slim/deepwork` → `.oh-my-zcode/...`
- OpenCode 专属路径/SQLite → ZCode 等价或删除
- 宿主能力不可用时不要照搬：动态 workflow 的 `isolation: "worktree"` 在 ZCode 会抛 `not implemented yet`，禁止写入文档或脚本

## 宿主能力边界（实测）

- **Worktree**：Desktop 原生（`EnterWorktree`/`ExitWorktree`、`worktreeCwd` 能力协商、`worktree_created` 时间线、`fork-to-worktree`、任务组）；托管目录在数据目录的 `.zcode/worktrees/<4位hex>/<name>`，位于仓库外。CLI 0.17.1 无 worktree 工具，且 `Agent` 无 cwd 参数，子智能体不会进入车道。
- **Design**：官方插件 `design@zcode-plugins-official` 自带 `design-system/<name>.md` 格式、`import-design-system.mjs`、`design-lint.mjs`。lint 退出码：0 通过、1 有违规、2 页面或系统文件读不了（不可当通过）。
- **子智能体技能**：`tools` 白名单会移除全部技能；`skills: [name]` 是唯一放行方式。真机已验:designer 子会话同时拿到 `Read/Write/Edit/Bash/Skill` 与 `skills: [design]` 放行(技能通过 `Skill` 工具加载)。
- **搜索与运行产物忽略(0.1.11 实测)**:ZCode 的 Grep 走内置 `rg.exe`(bundle 里参数为 `--no-config --hidden --color never --no-heading --with-filename --max-columns 500`,不传 `--no-ignore`),因此同时遵守 Git exclude 与 `.ignore`。用宿主自带 `D:\ZCode\resources\tools\ripgrep\rg.exe` 以同参数在临时仓库复现三组:`.git/info/exclude` 排除 `.oh-my-zcode/clonedeps/repos/` + `.ignore` 放行白名单 → 能搜到(`--hidden` 下 `.ignore` 优先级高于 Git exclude),`git status` 只剩 `.ignore`;仅 `info/exclude` 无 `.ignore` 白名单 → 搜不到(rg exit 1);`.gitignore` 排除 + `.ignore` 白名单 → 能搜到但仓库多出未跟踪的 `.gitignore`。所以运行产物排除写 `<common-dir>/info/exclude`(主仓与链接 worktree 共用、不改受控 `.gitignore`),`.ignore` 白名单必须保留。注意 `git rev-parse --git-common-dir` 在仓库根输出 `.git`、在子目录输出 `../.git` 这类相对当前目录的路径,需按当前目录解析或改用 `git rev-parse --path-format=absolute --git-common-dir`,再拼 `info/exclude`。
- **hook 输出上限**:SessionStart 注入上限 32768 字节(宿主默认 `hooks:{maxOutputBytes:32768, timeoutMs:60000}`;插件 hooks.json 的单个 hook 条目无法覆盖,只有 source 级配置能改)。另有第二道限额(0.18.4 bundle L14937 `rAc`/`h0i`、L14942):同一 SessionStart 的全部 hook 输出合并后按 `tAc=24e3`(24000 个 UTF-16 单元)截尾加 `...`,不报错,且与其他插件的 hook 输出共享;按 32768 字节算出的「余量」偏乐观约 8.5K,`--selftest` 现另报 `protocolUnits` 与 `mergedHeadroomUnits`。当前协议 19310 字节(约 19KB;`--selftest` 读的是工作区文件,行尾 CRLF;LF 归一化后 19114 字节)。宿主限额作用于 stdout 的 JSON 包装,`--selftest` 因此同时报 `protocolBytes`(本体)与 `emittedBytes`(19802 字节,含 `hookSpecificOutput` 外壳),余量按 `emittedBytes` 算为 12966 字节。`inject-orchestrator.mjs` 不做截断,超限时向 stderr 报警;注入失败时改为输出一行可见告警到 `additionalContext`(stderr 是否展示给用户未实测)。**真机已核**(0.1.7 时点,协议 18376 字节):新会话注入块里的协议段 18376 字节,与 `hooks/orchestrator-protocol.md` 逐字节一致(SHA256 相同),无截断、无告警前缀。注意宿主会把同一 SessionStart 的多个 hook 输出合并成一条 `SessionStart hook additional context: ` 文本(本插件协议前还有别家 hook 的 `#1`/`#2` 段),注入块总长因此大于协议本体(本机 18898 字节),不要用「总长 = 文件字节数」做断言,要比就比从 `# oh-my-zcode Orchestrator Protocol` 起的协议段。历史取证(0.1.6 时点,协议 18314 字节)当时是单 hook 无包装的 18301 字节 + 13 字节尾部空白。0.1.8 删除 council 段后协议为 16718 字节(`--selftest` 实测;本地直跑 hook,`additionalContext` 与文件 SHA256 一致 `dbaa6efe…`)。**0.1.8 真机已复跑**(2026-11-18 15:45,会话 `sess_d9aa7654…`):注入块里从 `# oh-my-zcode Orchestrator Protocol` 起的协议段与文件 LF 归一化后逐字节相同(SHA256 `a2e44dac…`,16391 字符 / 16537 字节),含 `### Independent Corroboration`,无 council 段;该会话 rollout 里 `council` 只出现 1 次,就是协议那句「there is no council subagent」。**0.1.9 增补**:协议改为 17510 字节(LF 归一化 17327 字节 / 17119 字符,SHA256 raw `31168209…`、LF `e56ac138…`),新增 oracle 段的「用户主动要求审查必派」硬触发与 Routing threshold 里对应的反例外;只有工作区实测值,尚无真机注入复核,新会话里比对协议段 SHA256 即可确认。**0.1.10 改动**:observer 模型表述改为「宿主默认模型」后协议为 17557 字节(LF 归一化 17374 字节 / 17166 字符,SHA256 raw `238b0462…`、LF `feebae25…`);`emit()` 改为写完 stdout 后主动 `process.exit(0)`,实测 stdin 挂 5s 时进程 1004ms 退出(旧版跟随 stdin 关闭,实测 5098ms)。**0.1.11 改动(未发布)**:补入上游 3.0.11 编排提示词的宿主无关规则(分步推进、`<user_request>` 原文、聚焦检查+退出码证据、subagent 总结非证据、复用同一子会话、持续完成/授权/压缩续作),协议为 19310 字节(LF 归一化 19114 字节 / 18896 字符,SHA256 raw `86db2dab…`、LF `33f73634…`),emitted 19802 字节、余量 12966 字节;**0.1.11 真机已复跑**(2026-12-28 09:45,ZCode Desktop 0.18.4,会话 `sess_2740e1eb-2ad4-4cf3-b4a2-176a9897490d`,工作区 `K:\zcode\oh-my-zcode`,模型 GLM-5.3):DB `part` 的 SessionStart `hook_context` 文本(19566 字节,前缀 256 字节为宿主合并的官方 design 插件 `#1` 与本插件 `#2` 编号头)中,从 `# oh-my-zcode Orchestrator Protocol` 起的协议段 19310 字节与文件逐字节相同(SHA256 raw `86db2dabe4f49cb52ee92d5084387cba78db88bff3bb7d6bd12738fb7c5fa1d9`),`bytes_equal=True`、嵌入段直抵文本末尾、无截断、无告警前缀;该会话完成(用户 prompt 与 assistant `OK` 均入库),新规则短语 `Persistence and Authorization`、`Summaries are claims, not evidence`、`<user_request>` 均在注入文本中。**0.1.12 改动(未发布,2026-12-28)**(改 observer 模型、visual-judge、`run_in_background`、嵌套委派、auto-continue 五处表述;仅工作区实测,未真机复核):协议 19390 字节(LF 归一化 19194 字节 / 18974 字符,SHA256 raw `f56168f3…`、LF `418eddda…`),emitted 19882 字节,`protocolUnits` 19170,合并余量 `mergedHeadroomUnits` 4830。**0.1.12 真机已复跑**(2026-12-28 14:23:52,ZCode Desktop 0.18.4,重启后恢复会话 `sess_adf6fc84-e92a-4376-b7af-39393eb268ce`,模型 GLM-5.4):DB `part` 的 SessionStart `hook_context` 文本(19426 字符,前缀 256 字符为宿主合并的官方 design 插件 `#1` 与本插件 `#2` 编号头)中,从 `# oh-my-zcode Orchestrator Protocol` 起的协议段 19390 字节 / 19170 单元 / 196 行,与工作区文件(CRLF)逐字节相同(SHA256 raw `f56168f3a79821cf…`),五处新表述齐全、旧表述为零,嵌入段直抵文本末尾、无截断、无告警前缀;日志 `hook.session_start_context.resolved` 于 06:23:52Z 记 `phase=pending, result=written`;observer 子会话探针复述的是新的 `observer.md:24`,运行模型与主会话同为 GLM-5.4,说明 agent 注册表在重启后重新加载。同一 DB 里本会话 02:47Z 的旧部件 SHA256 为 `86db2dab…`(即 0.1.11 文本),可作对照。
- **hook 身份过滤**:SessionStart 对子智能体会话同样触发。宿主把会话 `agentName` 原样作为 `agent_type` 传入(0.17.1 源码 `agent_type: e.agentName`)。本地 DB `model_usage.agent` 实证(5000+ 样本):主会话恒为 `zcode-agent`(main_turn/compact/session_title 一致),子会话一律 `zcode-<类型>`——`zcode-Explore`、`zcode-oracle`、`zcode-oh-my-zcode:designer`,workflow/expert 子会话为 `zcode-workflow`/`zcode-expert`,第三方插件的子智能体同样带该前缀。`inject-orchestrator.mjs` 因此用开放规则「`zcode-` 前缀且非 `zcode-agent` ⇒ 子会话」过滤,覆盖未知插件的子智能体;裸名/空值/非 JSON 按主 Agent 注入(宿主从不发送裸名,未知时注入是安全方向)。已知边界:用户自定义名为 `agent` 的子智能体会话名同为 `zcode-agent`,会被注入协议(仅多读一段文本,不影响其身份)。本地矩阵 10/10 通过;真机已验:designer 子会话(独立 rollout `model-io-sess_subagent_agent_*.jsonl`,`querySource=subagent`)的 system prompt 里没有协议文本。
- **子智能体加载与工具面(真机已验)**:插件 `agents/` 能被 ZCode 加载,但**要重启 ZCode 才进 agent 列表**(只跑 `plugins update` 不够,启动时缓存 agent 注册表)。子智能体请求不写主会话 rollout,而是独立文件 `model-io-sess_subagent_agent_<uuid>.jsonl`(`querySource=subagent`),这是验证子会话的唯一入口。实测 designer 子会话:`tools` 白名单生效(6 个,非主会话的 62 个;0.1.7 时记 61 个),system prompt 第二块就是 `agents/designer.md` 正文;`RespondToCoordinator` 由宿主自动注入给每个子智能体(即使没写进白名单)。0.1.8 重装重启后新会话的 `Available agent types for the Agent tool` 里列出 `oh-my-zcode:designer/fixer/librarian/observer/oracle` 共 5 个,外加内置 Explore、general-purpose 与各文档插件的 `visual-judge`(documents/pdf/presentations/spreadsheets:visual-judge),无 council;`oh-my-zcode:librarian` 的描述已是新的「Scope is external knowledge only; mapping the local repo belongs to Explore」,说明收窄真机生效。注意宿主同时暴露裸名(`designer/fixer/librarian/observer/oracle`)与命名空间名两份条目,描述相同,派单用哪一个都可以。
- **主会话无 Grep/Glob,子智能体白名单里有**:真机已核(0.1.8 新会话 rollout:主会话 62 个工具,早前记录 61 个属宿主漂移):主会话确实无 `Grep`/`Glob`(检索靠 `Read` + Bash `grep`/`find`)。但「写进 agent frontmatter 会被静默忽略」这句是错的:10-30 版 `agents/librarian.md` 的白名单里明确写着 `Grep`/`Glob`,11-04 的 librarian 会话确实调用了 6 次 `Grep`、2 次 `Glob`;0.17.1 bundle 里 explore toolset 的允许集也含这两个工具。差异在于「主会话 vs 子智能体工具表」,不是 Desktop/CLI 构建差异。当前实现改为不依赖这两个名字——协议与 fixer/designer/oracle 用「Read + Bash grep/find」措辞,librarian/observer 按只有 Read 的只读变体表述,全文不再出现裸 Glob/Grep 指令。
- **`model: inherit` 无效**:宿主 agent schema 的模型字段是 `modelSelection: {providerId, modelId}` 对象,字符串 `inherit` 被忽略;实测 designer 子会话跑 `auto/glm-5.3-flash`,与主会话模型不同。已从 5 份 agent 定义删除。**「子智能体统一用宿主默认模型」已被 0.18.4 证伪**:bundle `zhi`(L14907/L14909)的默认模型规则条件是 `source==="built-in"`,插件 agent 无 `modelSelection` 时落到 `parentSelection`,即**继承主会话当前模型**;DB `model_usage` 里 oracle(507 行)与 observer 的模型均与同时刻 `zcode-agent` 一致(本会话同为 GLM-5.4);designer 子会话的行已不在库里,当时的观察无法复核。被硬编码降到 `GLM-5.3-Flash` 的是内置 Explore/general-purpose(`KEc`:父模型为 GLM-5.4/GLM-5.3 时);宿主另有 `builtInModelInheritParent` 与 `pluginAgentModelSelectionOverrides` 运行时状态可覆盖,设置入口未核实。
- **agent 内联规则**:`File Operations Rules` 与协议重复是刻意的——ZCode 没有 include 机制,每个 agent 的 body 就是独立 system prompt。实际是 6 处、两种变体,改的时候按变体同步:
  - 可写变体(协议 + fixer + designer):`hooks/orchestrator-protocol.md`、`agents/fixer.md`、`agents/designer.md`(designer 措辞略有出入)
  - 只读变体(oracle / librarian / observer):仅首条 `READ-ONLY: inspect and report; do not modify files.` 一致;librarian 另有 `Prefer Read for file contents.`,observer 另有 `Read is your only tool — use it for the files specified in the prompt.`,oracle 另有 3 条(`Bash: diagnostics only`、`Read + Bash grep/find` 检索、不要用 `cat/head/tail/sed/awk` 只为读代码)
- **maxTurns 取舍**:只有 `fixer`(80) 与 `designer`(80) 设了上限,因为它们是反复改文件的执行车道;
  oracle/librarian/observer 不设上限——单次分析型车道,靠 `tools` 白名单与提示词约束,不进入改文件循环。**0.18.4 疑点**:bundle 里 `maxTurns` 15 处字面命中全是 schema/配置构造/透传,未找到把它用作停止条件的代码;未设上限的 oracle 单次跑了 83 次工具调用。`maxTurns: 80` 是否生效待一次超 80 轮的 fixer 实测。
- **0.18.4 审计增补(2026-12-28;bundle 行号 + 本机实证,逐项证据见上文对应条目)**:①主会话 Agent schema 只有 `description/prompt/subagent_type`(`jUn` L2917、`rRt` L2796:`subagents.alwaysBackground` 默认开),协议与本文不再写 `run_in_background`;②子会话工具表无 `Agent`/`SendMessage`(`tools:"*"` 的 general-purpose 探针实证),嵌套委派限制由「假设」升级为已验证;③压缩时宿主以 source `compact` 重跑 SessionStart 并把上下文并回(`l0i` L14937),协议不因压缩丢失,无需 PreCompact(hook 事件仅 SessionStart/UserPromptSubmit/PreToolUse/PermissionRequest/PostToolUse/PostToolUseFailure/Stop 七个);④Bash 的 `grep` 是 shell 函数,实际执行 `ugrep.exe -G --ignore-files --hidden -I --exclude-dir=.git ...`(ugrep 7.8.4):只读 `.gitignore`,不读 `.ignore` 也不读 `.git/info/exclude`——临时仓库实测,仅 `info/exclude` + `.ignore` 白名单时 Grep 工具(rg)与 Bash `grep` 都能搜到受管目录;项目 `.gitignore` 含 `.oh-my-zcode/` 时 rg 靠 `.ignore` 的 `!.oh-my-zcode/` 仍能搜到,Bash `grep` 搜不到,回退是 `grep --no-ignore-files`、从目标目录起搜或按路径 Read;⑤插件 `commands/*.md` 只由用户触发(宿主展开进 prompt 并按 `skills:` 注入「Required skills」),不进模型技能列表,模型无法执行 `/xxx`;`/auto-continue pause` 由该插件的 UserPromptSubmit 钩子拦截用户输入实现,协议改为直接读写 `~/.zcode/auto-continue/config.json` 的 `paused`;⑥官方 documents 0.2.10 / pdf 0.2.11 / presentations 0.2.10 / spreadsheets 0.2.10 已无 `agents/` 目录,`visual-judge` 子智能体不复存在(仅存于旧缓存),协议改为按可用 agent 列表条件化;⑦白名单里的 `mcp__` 工具在父会话 MCP 快照缺失时,子智能体启动即抛 ConfigurationError(`m1c` L14911),librarian 因此硬依赖 context7/gh_grep 在线;⑧`process` 型 hook 以 `mode:"argv"` 无 shell spawn(L2461),`command: "node"` 只认 ZCode 进程的 PATH。
- **0.1.12 取舍**:①保留内置 Explore,不换成插件自带 agent——它降级到 GLM-5.3-Flash 的事实只记录,协议仍按「定位代码、不做审查」的定位使用(用户决定);②不设 `permissionMode`——宿主对它的映射(bundle L14911 `c1c`)只会放宽权限:`bypassPermissions`/`dontAsk`→yolo、`acceptEdits`→edit、`auto`→auto,`default` 或不写即继承会话模式;唯一偏只读的 `plan` 同样约束 Bash,而 oracle 要靠 Bash 跑测试、看 git log。oracle/librarian/observer 的 `tools` 白名单已去掉 Edit/Write,剩余的 Bash 写入没有任何模式能表达「只许读」,继续靠提示词约束。

## 真机取证（ZCode 0.17.1 已跑）

CLI 清单只能证明「插件被加载」,证明不了 hook 真的跑过。真机证据在宿主自己的记录里:

- `~/.zcode/cli/rollout/model-io-sess_<id>.jsonl`:每行一次模型请求;`messagesKind=full` 且 `messageOffset=0` 的那条含完整上下文,主会话 `request.messages[3].content` 里能看到 `# oh-my-zcode Orchestrator Protocol` 与 `</Communication>` 结尾,即 SessionStart 注入成功。注意 `messagesKind=tail` 的行只是尾部切片,里面没有协议属正常,不代表注入失败。子智能体请求另存为 `model-io-sess_subagent_agent_<uuid>.jsonl`(`querySource=subagent`),主会话文件里找不到子会话属正常。另一条取证通道是 `~/.zcode/cli/db/db.sqlite` 的 `message`/`part` 表:0.1.7 重装重启后的新会话在 rollout 目录里暂时没有文件(可能在会话结束或宿主退出时才落盘),但模型请求已入库,`part.data` 里含 `# oh-my-zcode Orchestrator Protocol` 的那条即注入内容,可直接与协议文件做 SHA256 比对。查库前先把数据库复制到临时目录并用只读连接打开,避免干扰运行中的宿主。**复制时必须带上 `db.sqlite-wal`(和 `-shm`)**:宿主是 WAL 模式,只复制主库会读到旧快照——实测漏掉 wal 时新会话的请求整条不可见(主库 mtime 停在 15:08,wal 已写到 15:45),会误判成「hook 没跑」。
- `~/.zcode/cli/log/zcode-<date>.jsonl`:查 `bootstrap.app.startup.plugins.completed` 的 `hookCount`/`enabledPluginCount`,核对插件是否进入启动清单。0.18.4 的日志含逐次 hook 记录:`core.hooks` 的 `hook.run.allowed` / `hook.run.failed`,以及 `hook.session_start_context.resolved`(`phase` 为 `pending` 或 `compact`,`result` 为 `written` / `included` / `skipped_duplicate`)。
- 无头复跑(可选):`node <zcode.cjs> -p '<prompt>'`。CLI 只在入口文件所在目录找内置 provider:`<入口目录>/provider/zcode-builtin.json` 或向上五级的 `config/provider/zcode-builtin.json`(本机即 `D:\config\provider\...`),缺失直接报「无法定位 CLI ZCode Built-in Provider Config」。没有该文件时不要为此改安装目录,用上面的 rollout 取证即可。

## 验证

hook 手工断言（可复跑）。下面是 bash（Git Bash / WSL）；本机 pwsh 没有 `grep`，用后面的 PowerShell 版本。

```bash
cd oh-my-zcode
# 主 Agent 会话 → 注入协议
echo '{"session_id":"t","hook_event_name":"SessionStart"}' | ZCODE_PLUGIN_ROOT="$PWD" node hooks/inject-orchestrator.mjs
# 空 stdin → 容错
echo '' | ZCODE_PLUGIN_ROOT="$PWD" node hooks/inject-orchestrator.mjs
# 子智能体会话 → 应无输出（宿主传的是带前缀的名字）
echo '{"agent_type":"zcode-fixer"}' | ZCODE_PLUGIN_ROOT="$PWD" node hooks/inject-orchestrator.mjs
# 裸名 → 按主 Agent 注入（安全兜底，不是 bug）
echo '{"agent_type":"fixer"}' | ZCODE_PLUGIN_ROOT="$PWD" node hooks/inject-orchestrator.mjs
```

```powershell
cd oh-my-zcode
$env:ZCODE_PLUGIN_ROOT = (Get-Location).Path
'{"agent_type":"zcode-fixer"}' | node hooks/inject-orchestrator.mjs   # 应无输出（裸名 fixer 会注入，属安全兜底）
$out = '{"session_id":"t"}' | node hooks/inject-orchestrator.mjs
[Text.Encoding]::UTF8.GetByteCount($out)                        # 输出是 JSON 包装(含 hookSpecificOutput),总长必然大于协议本体;权威值看 --selftest 的 protocolBytes / emittedBytes;pwsh 管道按本地代码页重编码,字节数有偏差
```

自诊断：`node hooks/inject-orchestrator.mjs --selftest` 打印插件根、协议路径与字节数、剩余额度、子智能体过滤矩阵(exit 0 正常 / 1 协议文件缺失)。

安装后验证：设置→插件→个人分段安装 → 详情页应列出 5 子智能体/8 技能/4 命令/2 MCP/1 hook → 新建会话后 / 面板出现命令与技能。注意:`plugins list` 报 `commands: 1`(对含 7 个命令的 zcode-site 同样报 1,疑为目录计数口径),命令数不要用它判断,以 `commands list` 为准。

清单与技能发现（CLI 可跑，bash）：

```bash
cd <仓库根>
ZCODE="D:/ZCode/resources/glm/zcode.cjs"   # 按本机 zcode CLI 实际路径调整
node "$ZCODE" plugins validate oh-my-zcode     # Plugin manifest is valid
node "$ZCODE" skills list | grep -E "design:design|oh-my-zcode:worktrees"
node "$ZCODE" plugins list | grep -A2 "oh-my-zcode@"
```

设计系统门禁（designer 交付前必跑）：

```bash
S="<design 技能目录>/scripts/design-lint.mjs"
node "$S" page.html design-system/<name>.md --spacing   # 0 通过 / 1 违规 / 2 读不了
```