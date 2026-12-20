import { homedir } from "node:os";
import path from "node:path";
import { z } from "zod";
import { manualHook, object, setServer } from "../host-config";
import { readOptional } from "../private-files";
import type { HostAdapter } from "../host-adapter";

const home = () => process.env.GEMINI_CLI_HOME || path.join(homedir(), ".gemini");
const hookSchema = z.object({
  session_id: z.string().min(1).max(200),
  hook_event_name: z.enum(["SessionStart", "BeforeAgent", "AfterTool", "AfterAgent", "SessionEnd"]),
  cwd: z.string().max(4096).optional(),
  prompt: z.string().optional(),
  user_prompt: z.string().optional(),
  stop_hook_active: z.boolean().optional(),
}).passthrough();
const toEngine = {
  SessionStart: "SessionStart",
  BeforeAgent: "UserPromptSubmit",
  AfterTool: "PostToolUse",
  AfterAgent: "Stop",
  SessionEnd: "SessionEnd",
} as const;
const toHost: Record<string, string> = {
  SessionStart: "SessionStart",
  UserPromptSubmit: "BeforeAgent",
  PostToolUse: "AfterTool",
  Stop: "AfterAgent",
  SessionEnd: "SessionEnd",
};

export const gemini: HostAdapter = {
  runtime: "gemini",
  promptRequests: true,
  home,
  configPath: () => path.join(home(), "settings.json"),
  renderConfig(original, endpoint, key, previous, remove = false) {
    const data = object(original ? JSON.parse(original) : {});
    const digest = setServer(data, "mcpServers", { httpUrl: endpoint, headers: { Authorization: `Bearer ${key}` } }, previous, remove);
    return { text: JSON.stringify(data, null, 2) + "\n", digest };
  },
  async duplicateHookFiles(hostFile) {
    const matches: string[] = [];
    for (const file of new Set([hostFile, path.resolve(".gemini/settings.json")])) {
      const content = await readOptional(file);
      if (content && manualHook.test(content)) matches.push(file);
    }
    return matches;
  },
  hookInput(payload) {
    const input = hookSchema.parse(payload);
    const prompt = input.prompt || input.user_prompt;
    return {
      session_id: input.session_id,
      hook_event_name: toEngine[input.hook_event_name],
      ...(input.cwd ? { cwd: input.cwd } : {}),
      ...(prompt ? { prompt } : {}),
      ...(input.stop_hook_active !== undefined ? { stop_hook_active: input.stop_hook_active } : {}),
    };
  },
  hookOutput(input, { context, warning }) {
    const hookEventName = toHost[input.hook_event_name] ?? input.hook_event_name;
    return {
      ...(context ? { hookSpecificOutput: { hookEventName, additionalContext: context } } : {}),
      ...(warning ? { systemMessage: warning } : {}),
    };
  },
  hookFailure: (message) => ({ systemMessage: message }),
  setupLimit: "Gemini CLI extension loading and live hook/httpUrl delivery are not yet verified in a real session; verify in Gemini CLI before relying on automatic capture.",
};
