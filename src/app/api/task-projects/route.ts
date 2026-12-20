import { z } from "zod";
import { withAuth } from "@/lib/api";
import { configureProject, enableProject, getProject, listProjects, projectStatusCounts } from "@/features/tasks/projects";
import { openTaskPage } from "@/features/tasks/tasks";
import { projectConfigSchema } from "@/features/tasks/project-config";

const query = z.object({ project: z.string().uuid().optional(), preview: z.literal("1").optional() }).strict();

export const GET = withAuth("notes:read", async (req) => {
  const parsed = query.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) return Response.json({ error: "Invalid task page query" }, { status: 400 });
  const { project } = parsed.data;
  if (!project) return Response.json({ projects: listProjects() });
  const choice = getProject(project);
  return Response.json(choice ? { enabled: true, project: choice, ...(parsed.data.preview && { statusCounts: projectStatusCounts(project) }) } : { enabled: false });
});

export const POST = withAuth("notes:write", async (req) => {
  const parsed = z.union([z.object({ id: z.string().uuid() }).strict(), z.object({ folder: z.string().max(512) }).strict()])
    .safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid task page note" }, { status: 400 });
  if ("folder" in parsed.data) return Response.json({ enabled: true, note: { id: openTaskPage(parsed.data.folder) } });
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
  if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? "Invalid task page workflow" }, { status: 400 });
  return Response.json({ project: configureProject(parsed.data.id, parsed.data.config, parsed.data.revision) });
});
