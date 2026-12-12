import { requireAuth } from "@/lib/auth";
import { CalendarView } from "@/features/calendar/components/CalendarView";
import { folderTree } from "@/features/organization/folders";
import { getPropertyDefs } from "@/lib/properties";
import { parseChoices } from "@/features/calendar/task-table";
import { listProjects } from "@/features/tasks/projects";
import { taskStatuses } from "@/features/tasks/workflow";

export default async function CalendarPage({ searchParams }: {
  searchParams: Promise<{
    date?: string | string[]; folder?: string | string[]; tasks?: string | string[]; project?: string | string[];
    status?: string | string[]; priority?: string | string[];
  }>;
}) {
  await requireAuth();
  const { date, folder, tasks, project, status, priority } = await searchParams;
  const defs = getPropertyDefs();
  const projects = listProjects();
  const chosen = projects.find((p) => p.id === project);
  const requestedProject = chosen ? chosen.id : project === "inbox" ? "inbox" : "";
  const options = (name: string) => defs.find((def) => def.name === name && def.type === "select")?.options ?? [];
  const statusOptions = chosen ? taskStatuses(chosen, defs).map((s) => s.name) : options("status");
  return (
    <CalendarView
      vaultFolders={folderTree()}
      projects={projects}
      defs={defs}
      requestedDate={typeof date === "string" ? date : undefined}
      requestedFolder={typeof folder === "string" ? folder : undefined}
      requestedTasksOnly={tasks === "1"}
      requestedProject={requestedProject}
      requestedChoices={{ status: parseChoices(status, statusOptions), priority: parseChoices(priority, options("priority")) }}
    />
  );
}
