import { homedir } from "node:os";
import path from "node:path";
import { z } from "zod";
import { manualHook, object, setServer } from "../host-config";
import { readOptional } from "../private-files";
import type { HostAdapter } from "../host-adapter";

const configDir = () => process.env.ANTIGRAVITY_CONFIG_DIR || path.join(homedir(), ".gemini", "config");
const hookSchema = z.object({
  conversationId: z.string().min(1).max(200),
  hookEventName: z.enum(["SessionStart", "PreInvocation", "PostToolUse", "Stop"]),
  cwd: z.string().max(4096).optional(),
  workspacePaths: z.array(z.string().max(4096)).optional(),
  lastUserInput: z.string().optional(),
  invocationNum: z.number().int().min(0).optional(),
  continuationActive: z.boolean().optional(),
  toolCall: z.object({}).passthrough().optional(),
}).passthrough();

export const antigravity: HostAdapter = {
  runtime: "antigravity",
  promptRequests: true,
  home: configDir,
  configPath: () => path.join(configDir(), "mcp_config.json"),
  renderConfig(original, endpoint, key, previous, remove = false) {
    const data = object(original ? JSON.parse(original) : {});
    const digest = setServer(data, "mcpServers", { url: endpoint, headers: { Authorization: `Bearer ${key}` } }, previous, remove);
    return { text: JSON.stringify(data, null, 2) + "\n", digest };
  },
  async duplicateHookFiles(hostFile) {
    const matches: string[] = [];
    for (const file of new Set([path.join(path.dirname(hostFile), "hooks.json"), path.resolve(".agents/hooks.json")])) {
      const content = await readOptional(file);
      if (content && manualHook.test(content)) matches.push(file);
    }
    return matches;
  },
  hookInput(payload) {
    const input = hookSchema.parse(payload);
    const cwd = input.cwd || input.workspacePaths?.[0];
    const event = input.hookEventName === "PreInvocation"
      ? (input.invocationNum !== undefined && input.invocationNum > 0 ? "Noop" : "UserPromptSubmit")
      : input.hookEventName;
    return {
      session_id: input.conversationId,
      hook_event_name: event,
      ...(cwd ? { cwd } : {}),
      ...(input.lastUserInput ? { prompt: input.lastUserInput } : {}),
      ...(input.continuationActive !== undefined ? { stop_hook_active: input.continuationActive } : {}),
    };
  },
  hookOutput(input, { context, warning }) {
    if (input.hook_event_name === "Noop") return {};
    if (input.hook_event_name === "SessionStart" || input.hook_event_name === "UserPromptSubmit") {
      const text = [context, warning].filter(Boolean).join("\n");
      return text ? { injectSteps: [{ systemMessage: { systemMessage: text } }] } : {};
    }
    if (warning) process.stderr.write(warning + "\n");
    return {};
  },
  hookFailure(message) {
    process.stderr.write(message + "\n");
    return {};
  },
  setupLimit: "Antigravity mcp_config.json custom headers support and live hook delivery are not yet verified in a real session; verify in Antigravity before relying on automatic capture.",
};
