import { requireAuth } from "@/lib/auth";
import { getPropertyDefs } from "@/lib/properties";
import { parseChoices } from "@/features/calendar/task-table";
import { listProjects } from "@/features/tasks/projects";
import { TASK_SORTS } from "@/features/tasks/tasks";
import { statusFilterOptions } from "@/features/tasks/workflow";
import { TaskWorkspace } from "@/features/tasks/components/TaskWorkspace";

type Param = string | string[] | undefined;

const one = (value: Param) => typeof value === "string" ? value : undefined;
const oneOf = <T extends string>(value: Param, options: readonly T[], fallback: T) => options.find((o) => o === one(value)) ?? fallback;

export default async function TasksPage({ searchParams }: {
  searchParams: Promise<Record<"view" | "project" | "folder" | "status" | "priority" | "sort" | "dir" | "layout" | "grouped" | "completed", Param>>;
}) {
  await requireAuth();
  const query = await searchParams;
  const defs = getPropertyDefs();
  const projects = listProjects();
  const project = projects.find((p) => p.id === one(query.project));
  const view = project ? "all" : oneOf(query.view, ["all", "inbox"] as const, "all");
  const explicitLayout = one(query.layout) === "table" || one(query.layout) === "board";
  const layout = oneOf(query.layout, ["table", "board"] as const, "table");
  const explicitGrouped = one(query.grouped) === "1" || one(query.grouped) === "0";
  const grouped = one(query.grouped) === "1";
  const showCompleted = !project && one(query.completed) === "1";
  const options = (name: string) => defs.find((def) => def.name === name && def.type === "select")?.options ?? [];
  const statusOptions = statusFilterOptions(project, defs, view !== "inbox");

  return (
    <TaskWorkspace
      key={project ? `project:${project.id}` : `view:${view}`}
      base={{ view, project: project?.id }}
      projects={projects}
      defs={defs}
      pageMode
      explicitLayout={explicitLayout}
      explicitGrouped={explicitGrouped}
      initialGrouped={grouped}
      initial={{
        // A project hides the folder filter, so a leftover one must not narrow it unseen.
        folder: project ? "" : one(query.folder) ?? "",
        status: parseChoices(query.status, statusOptions),
        priority: parseChoices(query.priority, options("priority")),
        sort: oneOf(query.sort, TASK_SORTS, "title"),
        dir: oneOf(query.dir, ["asc", "desc"] as const, "asc"),
        layout,
        showCompleted,
      }}
    />
  );
}
