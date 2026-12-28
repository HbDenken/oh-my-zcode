#!/usr/bin/env node
// SessionStart hook：向主 Agent 会话注入 orchestrator 编排协议。
// 协议文本与插件一起分发，位于 hooks/orchestrator-protocol.md。

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// 子智能体会话同样触发 SessionStart。协议只该进主 Agent：子智能体读到
// 「你是 orchestrator、要委派子智能体」既错误又白烧 ~18KB 上下文。
//
// 身份判据（本地 DB model_usage.agent 实证，5000+ 样本）：宿主把会话 agentName
// 原样作为 agent_type 传入（ZCode 0.17.1 源码 `agent_type: e.agentName`）。
// 主会话恒为 `zcode-agent`（main_turn/compact/session_title 一致）；子会话一律
// `zcode-<类型>`——`zcode-Explore`、`zcode-oracle`、`zcode-oh-my-zcode:designer`，
// workflow/expert 子会话为 `zcode-workflow`/`zcode-expert`，第三方插件的子智能体
// 同样带前缀（如 `zcode-documents:visual-judge`）。
// 因此用开放规则「zcode- 前缀且非 zcode-agent」过滤，覆盖未知插件的子智能体；
// 裸名/无 agent_type/非 JSON 按主 Agent 注入——宿主从不发送裸名，未知时注入是
// 安全方向。已知边界：用户自定义名为 `agent` 的子智能体会话名也是 `zcode-agent`，
// 会被注入协议（后果仅是多读一段文本，不影响身份判定）。
const MAIN_AGENT_TYPE = 'zcode-agent';
const SUBAGENT_PREFIX = 'zcode-';

// 宿主有两道限额（docs/zcode-port.md「宿主能力边界」）：单体 hook 输出 32768 字节；
// 同一 SessionStart 的全部 hook 输出合并后 24000 个 UTF-16 单元，超出即截尾加
// `...`，不报错。两道都不自行截断协议——截断会造出半条规则，比不注入更糟，只告警。
const INJECT_LIMIT_BYTES = 32768;
const MERGED_CONTEXT_UNITS = 24000;
const STDIN_TIMEOUT_MS = 800;
// SessionStart payload 只有几 KB。上限只防宿主行为变化造成无界缓冲；超限截断后
// JSON.parse 失败会走「按主 Agent 注入」的安全方向，不会被误判成子会话。
const STDIN_MAX_BYTES = 65536;

// 插件根优先按本文件位置推导，不依赖宿主是否展开 hooks.json 里的变量。
const MODULE_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

const protocolPath = (root) => join(root, 'hooks', 'orchestrator-protocol.md');

function resolveRoot() {
  if (existsSync(protocolPath(MODULE_ROOT))) return MODULE_ROOT;
  const fromEnv = (process.env.ZCODE_PLUGIN_ROOT ?? '').trim();
  // env 兜底也要校验协议真实存在，避免返回一个读不到文件的根。
  if (fromEnv && existsSync(protocolPath(fromEnv))) return fromEnv;
  return MODULE_ROOT;
}

function message(error) {
  return error instanceof Error ? error.message : String(error);
}

// 失败也要回一条可见上下文：hook 的 stderr 是否展示给用户未实测，
// 只写 stderr 等于静默失效。
function hookPayload(additionalContext) {
  return JSON.stringify({
    hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext },
  });
}

function emit(additionalContext) {
  // 写完后主动退出：readStdin 的 800ms 超时只 resolve 不关进程，宿主若不关
  // stdin，进程会一直挂到 hook 超时。回调里退出可保证 stdout 已刷出。
  process.stdout.write(hookPayload(additionalContext), () => process.exit(0));
  process.exitCode = 0;
}

// hook 恒以 0 退出：失败经 fail() 转成可见告警，让会话照常启动。
// 非零退出在宿主端的语义未实测，可能被当作启动失败，风险大于收益。
function fail(reason) {
  emit(`[oh-my-zcode] 编排协议注入失败：${reason}。本次会话按无协议运行。`);
}

function readStdin() {
  if (process.stdin.isTTY) return Promise.resolve('');

  process.stdin.setEncoding('utf8');
  return new Promise((resolve) => {
    let input = '';
    let done = false;
    let timer;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(input);
    };
    // 宿主若不关闭 stdin，不能挂到 hook 超时被杀（那会变成静默零注入）。
    timer = setTimeout(() => {
      process.stdin.destroy();
      finish();
    }, STDIN_TIMEOUT_MS);

    process.stdin.on('data', (chunk) => {
      if (Buffer.byteLength(input, 'utf8') >= STDIN_MAX_BYTES) return;
      input += chunk;
    });
    process.stdin.on('end', finish);
    process.stdin.on('error', finish);
  });
}

function isSubagent(raw) {
  if (!raw.trim()) return false;

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return false; // 非 JSON payload：无法判定身份，按主 Agent 处理
  }
  if (!payload || typeof payload !== 'object') return false;

  const agentType = String(payload.agent_type ?? '').toLowerCase();
  return agentType.startsWith(SUBAGENT_PREFIX) && agentType !== MAIN_AGENT_TYPE;
}

function selftest() {
  const root = resolveRoot();
  const path = protocolPath(root);
  const exists = existsSync(path);
  const text = exists ? readFileSync(path, 'utf8') : '';
  const bytes = Buffer.byteLength(text, 'utf8');
  // 宿主限额作用于 stdout 的 JSON 包装（含 hookSpecificOutput 外壳），不是协议
  // 本体；两者相差数百字节，按本体算余量会偏乐观。
  const emittedBytes = exists ? Buffer.byteLength(hookPayload(text), 'utf8') : 0;
  // 合并限额按 UTF-16 单元计（即 string.length），且与其他插件的 hook 输出共享。
  const units = text.length;
  const probes = [
    ['主会话 main_turn', 'zcode-agent', false],
    ['内置 Explore 子会话（DB 实证）', 'zcode-Explore', true],
    ['本插件 fixer 子会话', 'zcode-fixer', true],
    ['本插件命名空间子会话（DB 实证）', 'zcode-oh-my-zcode:designer', true],
    ['第三方插件子会话', 'zcode-documents:visual-judge', true],
    ['workflow 子会话', 'zcode-workflow', true],
    ['expert 子会话', 'zcode-expert', true],
    ['裸名（宿主不发，按主 Agent 安全兜底）', 'oh-my-zcode:fixer', false],
    ['非 zcode- 名（按主 Agent）', 'build', false],
    ['空 agent_type（按主 Agent）', '', false],
  ];

  process.stdout.write(
    `${JSON.stringify(
      {
        moduleRoot: MODULE_ROOT,
        resolvedRoot: root,
        protocolPath: path,
        protocolExists: exists,
        protocolBytes: bytes,
        protocolUnits: units,
        emittedBytes,
        limitBytes: INJECT_LIMIT_BYTES,
        headroomBytes: INJECT_LIMIT_BYTES - emittedBytes,
        mergedContextLimitUnits: MERGED_CONTEXT_UNITS,
        mergedHeadroomUnits: MERGED_CONTEXT_UNITS - units,
        subagentFilter: Object.fromEntries(
          probes.map(([label, probe, expected]) => [
            `${label} (${probe || '<空>'})`,
            `${isSubagent(JSON.stringify({ agent_type: probe }))} (期望 ${expected})`,
          ]),
        ),
      },
      null,
      2,
    )}\n`,
  );
  process.exitCode = exists ? 0 : 1;
}

async function main() {
  if (process.argv.includes('--selftest')) {
    selftest();
    return;
  }

  if (isSubagent(await readStdin())) return;

  const path = protocolPath(resolveRoot());
  let protocol;
  try {
    protocol = readFileSync(path, 'utf8');
  } catch (error) {
    fail(`读不到 ${path}（${message(error)}）`);
    return;
  }

  const bytes = Buffer.byteLength(hookPayload(protocol), 'utf8');
  if (bytes > INJECT_LIMIT_BYTES) {
    process.stderr.write(
      `[oh-my-zcode] injected payload ${bytes}B exceeds ${INJECT_LIMIT_BYTES}B SessionStart limit; trim hooks/orchestrator-protocol.md\n`,
    );
  }
  // 合并上下文超限时宿主静默截尾（Verify / Communication 段先丢），上一条告警不会触发。
  if (protocol.length > MERGED_CONTEXT_UNITS) {
    process.stderr.write(
      `[oh-my-zcode] protocol is ${protocol.length} UTF-16 units, over the ${MERGED_CONTEXT_UNITS}-unit merged SessionStart context limit; the host truncates the tail silently; trim hooks/orchestrator-protocol.md\n`,
    );
  }

  emit(protocol);
}

main().catch((error) => fail(message(error)));