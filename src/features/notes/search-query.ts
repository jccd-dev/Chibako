/** A parsed search box query. Client-safe: no database imports. */
export interface SearchQuery {
  text: string;
  /** Limit to this folder and its subfolders. */
  folder?: string;
  /** Match note titles only. */
  titleOnly: boolean;
  /** Exact `type:`, `status:` and `priority:` values. */
  properties?: Record<string, string>;
  /** A project title from `project:`. */
  project?: string;
}

const PROPERTY_QUALIFIERS = new Set(["type", "status", "priority"]);

// `name:"quoted value"`, `name:value`, or any other whitespace-free token.
const TOKEN = /([A-Za-z]+):"([^"]*)"|([A-Za-z]+):(\S*)|\S+/g;

/**
 * `note:` searches titles only, `folder:` scopes to a folder, `project:` to a project and
 * `type:`, `status:` and `priority:` match exact values; quotes allow spaces and qualifiers
 * combine. Unknown or empty qualifiers stay plain text.
 */
export function parseSearchQuery(input: string): SearchQuery {
  const words: string[] = [];
  let folder: string | undefined;
  let project: string | undefined;
  let titleOnly = false;
  const properties: Record<string, string> = {};
  for (const match of input.matchAll(TOKEN)) {
    const name = (match[1] ?? match[3])?.toLowerCase();
    const value = (match[2] ?? match[4] ?? "").trim();
    if (name === "folder" && value.replace(/^\/+|\/+$/g, "")) folder = value.replace(/^\/+|\/+$/g, "");
    else if (name === "note" && value) { titleOnly = true; words.push(value); }
    else if (name === "project" && value) project = value;
    else if (name && PROPERTY_QUALIFIERS.has(name) && value) properties[name] = value;
    else words.push(match[0]);
  }
  return {
    text: words.join(" "), ...(folder ? { folder } : {}), titleOnly,
    ...(Object.keys(properties).length ? { properties } : {}), ...(project ? { project } : {}),
  };
}

/** The `folder:` qualifier for a path, quoted when it has spaces. */
export function folderQualifier(path: string): string {
  // shortcut: a path with both spaces and `"` cannot be quoted; add escapes if such folders appear.
  return /\s/.test(path) ? `folder:"${path}"` : `folder:${path}`;
}
