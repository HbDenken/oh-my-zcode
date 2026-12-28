# oh-my-zcode

ZCode 插件市场仓库，包含 **oh-my-zcode** —— 多智能体编排插件（[oh-my-opencode-slim](https://github.com/alvinunreal/oh-my-opencode-slim) 的 ZCode 移植版）。

主 Agent 作为 orchestrator，通过 SessionStart hook 注入编排协议，把非平凡工作委派给专家子智能体：fixer（有界执行）、designer（UI/UX）、librarian（文档调研）、oracle（战略顾问/疑难调试）、observer（视觉分析）+ ZCode 内置 Explore。

## 仓库结构

| 路径 | 说明 |
|---|---|
| `marketplace.json` | ZCode 插件市场清单 |
| `oh-my-zcode/` | 插件本体：agents / commands / hooks / skills / MCP 配置 |

> 本仓库是插件**源仓库**。`.oh-my-zcode/` 已在本仓库 `.gitignore` 中忽略,防止自测产生的运行产物被误提交;使用方仓库的忽略规则由插件运行时按需写入:通过 `git rev-parse --git-common-dir` 写 `<common-dir>/info/exclude` 隐藏运行产物(不改受控 `.gitignore`,主仓与链接 worktree 共用),同时用 `.ignore` 白名单保留 ZCode 检索可见性(见 `skills/clonedeps`、`skills/deepwork`、`skills/worktrees`、`commands/loop` 的 loop-history、`commands/interview` 的 interview 产物;`skills/worktrees` 在 Desktop 原生任务下由 ZCode 托管、不写忽略规则)。

## 安装

前置条件：系统 PATH 中有可用的 `node`（SessionStart hook 依赖）。

1. 克隆或下载本仓库到本地
2. 打开 ZCode → 设置 → 插件
3. 点右上角 **创建 → 添加插件市场**，选择本仓库根目录（含 `marketplace.json`）
4. 在 **个人** 分段找到 oh-my-zcode，点 **安装**
5. **新建会话** 生效。插件级子智能体（`agents/`）需**重启 ZCode** 才进 agent 列表（启动时缓存 agent 注册表，只跑 `plugins update` 不够）；hook 与已有定义的改动新会话即可生效。

## 插件详情

架构、子智能体职责、模型覆盖、功能差异与已知限制见 [oh-my-zcode/README.md](oh-my-zcode/README.md)。
