import { z } from "zod";
import { withAuth } from "@/lib/api";
import { configureProject, enableProject, getProject, listProjects } from "@/features/tasks/projects";
import { projectConfigSchema } from "@/features/tasks/project-config";
import { listTasks } from "@/features/tasks/tasks";

const query = z.object({
  project: z.union([z.string().uuid(), z.literal("inbox")]).optional(),
  offset: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
}).strict();

export const GET = withAuth("notes:read", async (req) => {
  const parsed = query.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) return Response.json({ error: "Invalid project query" }, { status: 400 });
  const { project, offset } = parsed.data;
  if (!project) return Response.json({ projects: listProjects() });
  const choice = project === "inbox" ? null : getProject(project);
  if (project !== "inbox" && !choice) return Response.json({ enabled: false });
  return Response.json({ enabled: true, project: choice, ...listTasks(project === "inbox" ? null : project, 50, offset) });
});

export const POST = withAuth("notes:write", async (req) => {
  const parsed = z.object({ id: z.string().uuid() }).strict().safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid project note" }, { status: 400 });
  enableProject(parsed.data.id);
  return Response.json({ enabled: true });
});

const configBody = z.object({
  id: z.string().uuid(),
  revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  config: projectConfigSchema,
}).strict();

export const PATCH = withAuth("notes:write", async (req) => {
  const parsed = configBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? "Invalid project workflow" }, { status: 400 });
  return Response.json({ project: configureProject(parsed.data.id, parsed.data.config, parsed.data.revision) });
});
