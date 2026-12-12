import { z } from "zod";
import { NextRequest } from "next/server";
import { withAuth } from "@/lib/api";
import { getNote, updateNote, deleteNote, isNoteKind } from "@/lib/notes";

export const GET = withAuth("notes:read", async (_req, _scopes, ctx) => {
  const { id } = await ctx.params;
  const note = getNote(id);
  if (!note) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ note });
});

export const PATCH = withAuth("notes:write", async (req: NextRequest, _scopes, ctx) => {
  const { id } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  if (!body || typeof body !== "object" || Array.isArray(body)) return Response.json({ error: "Invalid body" }, { status: 400 });
  if (body.expected_revision !== undefined && (!Number.isSafeInteger(body.expected_revision) || body.expected_revision < 1)) {
    return Response.json({ error: "Invalid revision" }, { status: 400 });
  }
  const collection = z.object({folder:z.string().min(1).max(512),revision:z.number().int().positive()}).strict().optional().safeParse(body.collection);
  if (!collection.success) return Response.json({error:"Invalid collection."},{status:400});
  const updated = updateNote(id, {
    collection: collection.data,
    expected_revision: body.expected_revision,
    title: typeof body.title === "string" ? body.title : undefined,
    folder: typeof body.folder === "string" ? body.folder : undefined,
    content: typeof body.content === "string" ? body.content : undefined,
    kind: isNoteKind(body.kind) ? body.kind : undefined,
    is_pinned: body.is_pinned === 1 || body.is_pinned === 0 ? body.is_pinned : undefined,
    properties: body.properties && typeof body.properties === "object" && !Array.isArray(body.properties) ? body.properties : undefined,
  });
  if (!updated) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ note: updated });
});

export const DELETE = withAuth("notes:write", async (_req, _scopes, ctx) => {
  const { id } = await ctx.params;
  if (!deleteNote(id)) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ ok: true, trashed: true });
});
