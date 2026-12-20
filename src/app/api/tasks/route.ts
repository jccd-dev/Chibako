import { z } from "zod";
import { withAuth } from "@/lib/api";
import { countTaskColumns, queryTasks, taskFolders, taskProperties, TASK_SORTS } from "@/features/tasks/tasks";
import { taskFilterSchema } from "@/features/tasks/task-query-schema";

const query = taskFilterSchema.extend({
  column: z.string().min(1).max(100).optional(),
  other: z.literal("1").optional(),
  sort: z.enum(TASK_SORTS).optional(),
  dir: z.enum(["asc", "desc"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
  counts: z.literal("1").optional(),
}).strict();

export const GET = withAuth("notes:read", async (req) => {
  const parsed = query.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) return Response.json({ error: "Invalid task query" }, { status: 400 });
  const { counts, other, ...filters } = parsed.data;
  const taskQuery = { ...filters, other: Boolean(other) };
  return Response.json({ ...queryTasks(taskQuery), ...(counts && { counts: countTaskColumns(taskQuery), folders: taskFolders(taskQuery), properties: taskProperties(taskQuery) }) });
});
