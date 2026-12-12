import { z } from "zod";
import { withAuth } from "@/lib/api";
import { getCollection, saveCollection } from "@/features/collections/collections";

export const GET = withAuth("notes:read", async req =>
  Response.json(getCollection(req.nextUrl.searchParams.get("folder") ?? "")));

const change = z.object({ folder:z.string().min(1).max(512), revision:z.number().int().nonnegative(), config:z.unknown() }).strict();

export const PUT = withAuth("schema:write", async req => {
  const parsed = change.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({error:"Invalid collection settings."},{status:400});
  const {folder,revision,config} = parsed.data;
  return Response.json(saveCollection(folder,revision,config));
});
