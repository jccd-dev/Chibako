import { z } from "zod";
import { withAuth } from "@/lib/api";
import { isNoteDate } from "@/features/calendar/note-dates";
import { queryDatedNotes, TASK_VIEWS } from "@/features/tasks/tasks";
import { taskFilterSchema } from "@/features/tasks/task-query-schema";

const day = z.string().refine(isNoteDate);
const query = taskFilterSchema.extend({ view: z.enum(TASK_VIEWS).default("notes"), from: day, to: day }).strict();

export const GET = withAuth("notes:read", async (req) => {
  const parsed = query.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success || parsed.data.from > parsed.data.to) return Response.json({ error: "Invalid calendar query" }, { status: 400 });
  const { from, to, ...filters } = parsed.data;
  return Response.json(queryDatedNotes(filters, from, to));
});
