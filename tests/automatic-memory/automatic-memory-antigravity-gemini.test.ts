import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { antigravity } from "../../scripts/memory/antigravity/adapter";
import { gemini } from "../../scripts/memory/gemini/adapter";
import { profileSchema } from "../../scripts/memory/profile";
import { runMemoryEvent, type MemoryCall } from "../../scripts/memory/runtime";
import { sessionMemorySchema } from "../../src/features/memory/types";

async function withTempDir<T>(run: (directory: string) => Promise<T>): Promise<T> {
  const directory = await mkdtemp(path.join(tmpdir(), "chibako-agy-gemini-"));
  await chmod(directory, 0o700);
  try { return await run(directory); }
  finally { await rm(directory, { recursive: true, force: true }); }
}

function captureStderr(run: () => void): string {
  const original = process.stderr.write.bind(process.stderr);
  let output = "";
  process.stderr.write = ((chunk: string | Uint8Array) => {
    output += chunk.toString();
    return true;
  }) as typeof process.stderr.write;
  try { run(); }
  finally { process.stderr.write = original; }
  return output;
}

test("Antigravity maps camelCase protojson inputs and gates PreInvocation by invocationNum", () => {
  const base = { conversationId: "conv-1", cwd: "/repo", lastUserInput: "Fix bug", toolCall: { name: "run_command" } };
  assert.deepEqual(antigravity.hookInput({ ...base, hookEventName: "SessionStart" }), {
    session_id: "conv-1", hook_event_name: "SessionStart", cwd: "/repo", prompt: "Fix bug",
  });
  assert.deepEqual(antigravity.hookInput({ conversationId: "conv-2", hookEventName: "SessionStart", workspacePaths: ["/ws"] }), {
    session_id: "conv-2", hook_event_name: "SessionStart", cwd: "/ws",
  });
  assert.equal(antigravity.hookInput({ ...base, hookEventName: "PreInvocation" }).hook_event_name, "UserPromptSubmit");
  assert.equal(antigravity.hookInput({ ...base, hookEventName: "PreInvocation", invocationNum: 0 }).hook_event_name, "UserPromptSubmit");
  assert.equal(antigravity.hookInput({ ...base, hookEventName: "PreInvocation", invocationNum: 1 }).hook_event_name, "Noop");
  assert.equal(antigravity.hookInput({ ...base, hookEventName: "PreInvocation", invocationNum: 5 }).hook_event_name, "Noop");
  assert.equal(antigravity.hookInput({ ...base, hookEventName: "PostToolUse" }).hook_event_name, "PostToolUse");
  assert.deepEqual(antigravity.hookInput({ ...base, hookEventName: "Stop", continuationActive: true }), {
    session_id: "conv-1", hook_event_name: "Stop", cwd: "/repo", prompt: "Fix bug", stop_hook_active: true,
  });
  for (const invalid of [
    { ...base, hookEventName: "PreToolUse" },
    { ...base, conversationId: "", hookEventName: "SessionStart" },
    { ...base, hookEventName: "PreInvocation", invocationNum: -1 },
  ]) {
    assert.throws(() => antigravity.hookInput(invalid));
  }
});

test("Antigravity outputs strict protojson without unrecognized keys", () => {
  const start = antigravity.hookInput({ conversationId: "c1", hookEventName: "SessionStart" });
  assert.deepEqual(antigravity.hookOutput(start, { context: "ctx", warning: "warn" }), {
    injectSteps: [{ systemMessage: { systemMessage: "ctx\nwarn" } }],
  });
  assert.deepEqual(antigravity.hookOutput(start, {}), {});

  const pre0 = antigravity.hookInput({ conversationId: "c1", hookEventName: "PreInvocation", invocationNum: 0 });
  assert.deepEqual(antigravity.hookOutput(pre0, { context: "hello" }), {
    injectSteps: [{ systemMessage: { systemMessage: "hello" } }],
  });
  assert.deepEqual(antigravity.hookOutput(pre0, { request: "ignored" }), {});

  const pre1 = antigravity.hookInput({ conversationId: "c1", hookEventName: "PreInvocation", invocationNum: 1 });
  assert.deepEqual(antigravity.hookOutput(pre1, { context: "nope", warning: "nope" }), {});

  const post = antigravity.hookInput({ conversationId: "c1", hookEventName: "PostToolUse" });
  const stop = antigravity.hookInput({ conversationId: "c1", hookEventName: "Stop" });
  assert.match(captureStderr(() => {
    assert.deepEqual(antigravity.hookOutput(post, { context: "nope", warning: "post warn" }), {});
  }), /post warn/);
  assert.match(captureStderr(() => {
    assert.deepEqual(antigravity.hookOutput(stop, { request: "nope", warning: "stop warn" }), {});
  }), /stop warn/);
  assert.match(captureStderr(() => {
    assert.deepEqual(antigravity.hookFailure("boom"), {});
  }), /boom/);
});

test("Antigravity PreInvocation follow-ups are no-ops and promptRequests stays non-blocking on Stop", async () => withTempDir(async (directory) => {
  const calls: string[] = [];
  const call: MemoryCall = async (name) => {
    calls.push(name);
    if (name === "memory_status") return { continuity: 1 };
    if (name === "memory_session") return { saved: true, request_id: "x", note_id: "n", revision: "a".repeat(64) };
    return {};
  };
  await runMemoryEvent({
    runtime: "antigravity", promptRequests: true, directory, enabled: true, call,
    input: antigravity.hookInput({ conversationId: "agy-1", hookEventName: "PreInvocation", invocationNum: 0 }),
  });
  calls.length = 0;
  const noop = await runMemoryEvent({
    runtime: "antigravity", promptRequests: true, directory, enabled: true, call,
    input: antigravity.hookInput({ conversationId: "agy-1", hookEventName: "PreInvocation", invocationNum: 2 }),
  });
  assert.deepEqual(noop, {});
  assert.deepEqual(calls, []);

  for (let index = 0; index < 40; index++) {
    await runMemoryEvent({
      runtime: "antigravity", promptRequests: true, directory, enabled: true, call,
      input: antigravity.hookInput({ conversationId: "agy-1", hookEventName: "PostToolUse" }),
    });
  }
  const stopped = await runMemoryEvent({
    runtime: "antigravity", promptRequests: true, directory, enabled: true, call,
    input: antigravity.hookInput({ conversationId: "agy-1", hookEventName: "Stop" }),
  });
  assert.equal(stopped.request, undefined);

  const next = await runMemoryEvent({
    runtime: "antigravity", promptRequests: true, directory, enabled: true, call,
    input: antigravity.hookInput({ conversationId: "agy-1", hookEventName: "PreInvocation", invocationNum: 0 }),
  });
  assert.match(String(next.context), /Memory checkpoint due/);
}));

test("Antigravity CLI exits cleanly with {} on PreInvocation invocationNum > 0 without touching MCP", async () => withTempDir(async (directory) => {
  const profileDir = path.join(directory, "profile");
  await mkdir(profileDir, { mode: 0o700 });
  await writeFile(path.join(profileDir, "profile.json"), JSON.stringify({
    version: 1, runtime: "antigravity", name: "default", endpoint: "https://vault.invalid/mcp",
    api_key: "synthetic-key", principal_id: "p1", area: "Agent Memory", enabled: true,
    connected_at: "2026-01-01T00:00:00.000Z", host: { file: path.join(directory, "mcp_config.json"), digest: "d" },
  }), { mode: 0o600 });
  const result = await new Promise<{ code: number | null; stdout: string }>((resolve, reject) => {
    const child = spawn(process.execPath, ["--import", "tsx", "scripts/agent-memory.ts", "antigravity", "hook", "--profile-dir", profileDir], {
      cwd: process.cwd(), stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); });
    child.once("error", reject);
    child.once("close", (code) => resolve({ code, stdout }));
    child.stdin.end(JSON.stringify({ conversationId: "c1", hookEventName: "PreInvocation", invocationNum: 3 }));
  });
  assert.equal(result.code, 0);
  assert.deepEqual(JSON.parse(result.stdout), {});
}));

test("Antigravity config rendering, removal, and duplicate hook detection", async () => withTempDir(async (directory) => {
  const previousEnv = process.env.ANTIGRAVITY_CONFIG_DIR;
  process.env.ANTIGRAVITY_CONFIG_DIR = directory;
  try {
    assert.equal(antigravity.home(), directory);
    assert.equal(antigravity.configPath(), path.join(directory, "mcp_config.json"));
  } finally {
    if (previousEnv === undefined) delete process.env.ANTIGRAVITY_CONFIG_DIR;
    else process.env.ANTIGRAVITY_CONFIG_DIR = previousEnv;
  }
  const initial = JSON.stringify({ mcpServers: { other: { url: "https://other.example/mcp" } }, theme: "dark" });
  const rendered = antigravity.renderConfig(initial, "https://vault.example/mcp", "synthetic-key");
  const parsed = JSON.parse(rendered.text);
  assert.equal(parsed.theme, "dark");
  assert.deepEqual(parsed.mcpServers.other, { url: "https://other.example/mcp" });
  assert.deepEqual(parsed.mcpServers["chibako-memory"], {
    url: "https://vault.example/mcp", headers: { Authorization: "Bearer synthetic-key" },
  });
  assert.throws(() => antigravity.renderConfig(rendered.text, "https://vault.example/mcp", "other-key"));
  const profile = profileSchema.parse({
    version: 1, runtime: "antigravity", name: "default", endpoint: "https://vault.example/mcp",
    api_key: "synthetic-key", principal_id: "p", area: "Memory", enabled: false,
    connected_at: "2026-01-01T00:00:00.000Z", host: { file: path.join(directory, "mcp_config.json"), digest: rendered.digest },
  });
  const removed = antigravity.renderConfig(rendered.text, "https://vault.example/mcp", "synthetic-key", profile, true);
  assert.equal(JSON.parse(removed.text).mcpServers["chibako-memory"], undefined);
  assert.deepEqual(JSON.parse(removed.text).mcpServers.other, { url: "https://other.example/mcp" });

  const hostFile = path.join(directory, "mcp_config.json");
  const dupFile = path.join(directory, "hooks.json");
  await writeFile(dupFile, JSON.stringify({ hook: { command: "node ./bin/memory.mjs antigravity" } }));
  assert.deepEqual(await antigravity.duplicateHookFiles(hostFile), [dupFile]);
}));

test("Gemini CLI maps native events, encodes outputs, and supports httpUrl config", async () => withTempDir(async (directory) => {
  const cases = [
    ["SessionStart", "SessionStart"],
    ["BeforeAgent", "UserPromptSubmit"],
    ["AfterTool", "PostToolUse"],
    ["AfterAgent", "Stop"],
    ["SessionEnd", "SessionEnd"],
  ] as const;
  for (const [nativeEvent, engineEvent] of cases) {
    const input = gemini.hookInput({ session_id: "g1", hook_event_name: nativeEvent, cwd: "/repo", prompt: "", user_prompt: "hello", stop_hook_active: true });
    assert.deepEqual(input, {
      session_id: "g1", hook_event_name: engineEvent, cwd: "/repo", prompt: "hello", stop_hook_active: true,
    });
    assert.deepEqual(gemini.hookOutput(input, { context: "ctx", request: "ignored", warning: "warn" }), {
      hookSpecificOutput: { hookEventName: nativeEvent, additionalContext: "ctx" },
      systemMessage: "warn",
    });
  }
  assert.throws(() => gemini.hookInput({ session_id: "g1", hook_event_name: "Unknown" }));
  assert.deepEqual(gemini.hookFailure("bad"), { systemMessage: "bad" });

  const call: MemoryCall = async (name) => name === "memory_status" ? { continuity: 1 } : {};
  await runMemoryEvent({
    runtime: "gemini", promptRequests: true, directory, enabled: true, call,
    input: gemini.hookInput({ session_id: "g2", hook_event_name: "BeforeAgent" }),
  });
  for (let index = 0; index < 40; index++) {
    await runMemoryEvent({
      runtime: "gemini", promptRequests: true, directory, enabled: true, call,
      input: gemini.hookInput({ session_id: "g2", hook_event_name: "AfterTool" }),
    });
  }
  assert.equal((await runMemoryEvent({
    runtime: "gemini", promptRequests: true, directory, enabled: true, call,
    input: gemini.hookInput({ session_id: "g2", hook_event_name: "AfterAgent" }),
  })).request, undefined);
  assert.match(String((await runMemoryEvent({
    runtime: "gemini", promptRequests: true, directory, enabled: true, call,
    input: gemini.hookInput({ session_id: "g2", hook_event_name: "BeforeAgent" }),
  })).context), /Memory checkpoint due/);

  const previousEnv = process.env.GEMINI_CLI_HOME;
  process.env.GEMINI_CLI_HOME = directory;
  try {
    assert.equal(gemini.home(), directory);
    assert.equal(gemini.configPath(), path.join(directory, "settings.json"));
  } finally {
    if (previousEnv === undefined) delete process.env.GEMINI_CLI_HOME;
    else process.env.GEMINI_CLI_HOME = previousEnv;
  }
  const rendered = gemini.renderConfig(JSON.stringify({ selectedAuthType: "oauth" }), "https://vault.example/mcp", "synthetic-key");
  const parsed = JSON.parse(rendered.text);
  assert.equal(parsed.selectedAuthType, "oauth");
  assert.deepEqual(parsed.mcpServers["chibako-memory"], {
    httpUrl: "https://vault.example/mcp", headers: { Authorization: "Bearer synthetic-key" },
  });
  const profile = profileSchema.parse({
    version: 1, runtime: "gemini", name: "default", endpoint: "https://vault.example/mcp",
    api_key: "synthetic-key", principal_id: "p", area: "Memory", enabled: false,
    connected_at: "2026-01-01T00:00:00.000Z", host: { file: path.join(directory, "settings.json"), digest: rendered.digest },
  });
  const removed = gemini.renderConfig(rendered.text, "https://vault.example/mcp", "synthetic-key", profile, true);
  assert.equal(JSON.parse(removed.text).mcpServers["chibako-memory"], undefined);
  const settingsFile = path.join(directory, "settings.json");
  await writeFile(settingsFile, JSON.stringify({ hooks: { BeforeAgent: [{ command: "node memory.mjs gemini" }] } }));
  assert.deepEqual(await gemini.duplicateHookFiles(settingsFile), [settingsFile]);
}));

test("server memory_session schema accepts antigravity and gemini runtimes", () => {
  for (const runtime of ["antigravity", "gemini"] as const) {
    assert.equal(sessionMemorySchema.parse({ action: "read", runtime, session_id: "s1" }).runtime, runtime);
  }
});
