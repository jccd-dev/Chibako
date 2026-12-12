import { notFound } from "next/navigation";
import { NoteInputError } from "@/lib/note-errors";
import { requireAuth } from "@/lib/auth";
import { getCollection } from "@/features/collections/collections";
import { CollectionWorkspace } from "@/features/collections/components/CollectionWorkspace";

export default async function CollectionsPage({
  searchParams,
}: {
  searchParams: Promise<{
    folder?: string | string[];
    view?: string | string[];
  }>;
}) {
  await requireAuth();
  const { folder, view } = await searchParams;
  if (typeof folder !== "string") notFound();
  let collection;
  try { collection = getCollection(folder); }
  catch (error) {
    if (error instanceof NoteInputError) notFound();
    throw error;
  }
  return (
    <CollectionWorkspace
      key={JSON.stringify([folder, view])}
      initial={collection}
      initialView={typeof view === "string" ? view : "all"}
    />
  );
}
