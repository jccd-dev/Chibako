import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

async function main() {
  const vault = mkdtempSync(join(tmpdir(), "chibako-mcp-stdio-"));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(process.cwd(), "dist/mcp/server.mjs")],
    env: { ...getDefaultEnvironment(), CHIBAKO_DATA_DIR: vault },
    stderr: "pipe",
  });
  const client = new Client({ name: "stdio-smoke", version: "1" });
  try {
    await client.connect(transport);
    const tools = await client.listTools();
    assert.ok(tools.tools.some((tool) => tool.name === "list_notes"));
    assert.ok(tools.tools.some((tool) => tool.name === "index_embeddings"));
    const result = await client.callTool({ name: "list_notes", arguments: {} });
    assert.equal(result.isError, undefined);
    assert.deepEqual(result.structuredContent, { count: 0, notes: [] });
    const created = await client.callTool({ name: "create_task", arguments: { title: "Stdio task", date: "2026-12-19" } });
    const receipt = CallToolResultSchema.parse(created).structuredContent;
    assert.ok(receipt);
    const { id, content_revision } = receipt;
    const saved = await client.callTool({ name: "update_task", arguments: { id, expected_revision: content_revision, status: "Done" } });
    assert.equal(saved.isError, undefined);
    const task = await client.callTool({ name: "get_task", arguments: { id } });
    assert.equal(CallToolResultSchema.parse(task).structuredContent?.status_group, "done");
  } finally {
    await client.close();
    rmSync(vault, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
