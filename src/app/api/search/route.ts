import { NextRequest } from "next/server";
import { withAuthAny } from "@/lib/api";
import { searchNotes, type PropertyFilter } from "@/lib/notes";
import { parseSearchQuery } from "@/features/notes/search-query";
import { listProjects } from "@/features/tasks/projects";

export const GET = withAuthAny(["notes:read", "search:read"], async (req: NextRequest) => {
  const q = req.nextUrl.searchParams.get("q") ?? "";
  // Optional property filter: ?q=foo&prop.status=done&prop.tags=work
  const props: PropertyFilter[] = [];
  for (const [key, value] of req.nextUrl.searchParams.entries()) {
    if (key.startsWith("prop.") && value) props.push({ key: key.slice(5), value });
  }
  const { text, folder, titleOnly, properties = {}, project } = parseSearchQuery(q);
  for (const [key, value] of Object.entries(properties)) props.push({ key, value, exact: true });
  if (project) {
    const name = project.toLowerCase();
    const ids = listProjects()
      .filter((p) => p.title.toLowerCase() === name || `${p.folder}/${p.title}`.toLowerCase() === name)
      .map((p) => p.id);
    props.push({ key: "task_project_id", value: ids, exact: true });
  }
  return Response.json({ query: q, results: searchNotes(text, props, { folder, titleOnly }) });
});
