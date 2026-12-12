import type { Collection } from "./types";

export async function updateCollection({folder,revision,...config}: Collection): Promise<Collection> {
  const response = await fetch("/api/collections", {
    method: "PUT", headers: {"Content-Type":"application/json"},
    body: JSON.stringify({folder, revision, config}),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Could not save collection.");
  return data;
}
