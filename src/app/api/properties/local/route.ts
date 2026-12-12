import { z } from "zod";
import { withAuth } from "@/lib/api";
import { saveLocalFields } from "@/features/collections/collections";

const change = z.object({note_id:z.string().min(1).max(100),revision:z.number().int().nonnegative(),fields:z.unknown()}).strict();

export const PUT = withAuth("notes:write", async req => {
  const parsed = change.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({error:"Invalid note fields."},{status:400});
  const {note_id,revision,fields} = parsed.data;
  return Response.json(saveLocalFields(note_id,revision,fields));
});
