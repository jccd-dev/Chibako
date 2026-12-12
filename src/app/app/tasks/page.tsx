import Link from "next/link";
import { requireAuth } from "@/lib/auth";
import { getPropertyDefs } from "@/lib/properties";
import { folderTree } from "@/features/organization/folders";
import { parseChoices } from "@/features/calendar/task-table";
import { folderChoices } from "@/features/calendar/task-folder";
import { listProjects } from "@/features/tasks/projects";
import { TASK_SORTS, TASK_VIEWS } from "@/features/tasks/tasks";
import { projectLabels, statusFilterOptions } from "@/features/tasks/workflow";
import { TaskWorkspace } from "@/features/tasks/components/TaskWorkspace";
import { cn } from "@/lib/utils";

type Param = string | string[] | undefined;

const one = (value: Param) => typeof value === "string" ? value : undefined;
const oneOf = <T extends string>(value: Param, options: readonly T[], fallback: T) => options.find((o) => o === one(value)) ?? fallback;

export default async function TasksPage({ searchParams }: {
  searchParams: Promise<Record<"view" | "project" | "folder" | "status" | "priority" | "sort" | "dir" | "layout", Param>>;
}) {
  await requireAuth();
  const query = await searchParams;
  const defs = getPropertyDefs();
  const projects = listProjects();
  const project = projects.find((p) => p.id === one(query.project));
  const view = project ? "all" : oneOf(query.view, TASK_VIEWS, "all");
  const layout = oneOf(query.layout, ["table", "board"] as const, "table");
  const options = (name: string) => defs.find((def) => def.name === name && def.type === "select")?.options ?? [];
  const statusOptions = statusFilterOptions(project, defs, view !== "inbox");
  const link = (params: string, label: string, active: boolean) => (
    <Link key={params} href={`/app/tasks${params}${layout === "board" ? `${params ? "&" : "?"}layout=board` : ""}`} aria-current={active ? "page" : undefined}
      className={cn("shrink-0 rounded-md px-2.5 py-1 text-sm hover:bg-muted", active && "bg-muted font-medium")}>
      {label}
    </Link>
  );
  const names = projectLabels(projects);
  const title = project ? names.get(project.id) : { all: "All tasks", inbox: "Inbox", notes: "All notes" }[view];

  return (
    <TaskWorkspace
      key={JSON.stringify(query)}
      base={{ view, project: project?.id }}
      projects={projects}
      defs={defs}
      folders={folderChoices(folderTree())}
      initial={{
        folder: one(query.folder) ?? "",
        status: parseChoices(query.status, statusOptions),
        priority: parseChoices(query.priority, options("priority")),
        sort: oneOf(query.sort, TASK_SORTS, "title"),
        dir: oneOf(query.dir, ["asc", "desc"] as const, "asc"),
        layout,
      }}
      nav={(
        <header className="border-b border-border px-4 pt-3 sm:px-6">
          <div className="flex items-baseline gap-3">
            <h1 className="text-lg font-semibold tracking-tight">Tasks</h1>
            <span className="truncate text-sm text-muted-foreground">{title}</span>
            {project && <Link href={`/app/note/${project.id}`} className="text-xs hover:underline">Open project note</Link>}
          </div>
          <nav aria-label="Task views" className="-mx-1 flex gap-1 overflow-x-auto py-2">
            {link("", "All tasks", !project && view === "all")}
            {link("?view=inbox", "Inbox", !project && view === "inbox")}
            {link("?view=notes", "All notes", !project && view === "notes")}
            {projects.map((p) => link(`?project=${p.id}`, names.get(p.id)!, p.id === project?.id))}
          </nav>
        </header>
      )}
    />
  );
}
