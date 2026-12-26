"use client";

import { PropertyRow } from "@/components/PropertyRow";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { PropertyDef } from "@/lib/property-types";
import type { PropValue } from "@/lib/markdown";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import type { Collection } from "../types";
import type { CollectionResult, CollectionRow } from "../views";
import { DEFAULT_VIEW, type CollectionView } from "../view-types";
import { updateCollection } from "../collection-client";
import { CollectionSettings } from "../CollectionSettings";
import { ViewDialog } from "./ViewDialog";

function useRows(
  folder: string,
  view: string,
  refresh: number,
  group?: string,
  enabled = true,
) {
  const [page, setPage] = useState(1);
  const [snapshot, setSnapshot] = useState<{
    result: CollectionResult;
    key: string;
  } | null>(null);
  const [error, setError] = useState("");
  const key = JSON.stringify([folder, view, page, refresh, group]);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ folder, view, page: String(page) });
    if (group !== undefined) params.set("group", group);
    fetch(`/api/collections/query?${params}`, { signal: controller.signal })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok)
          throw new Error(data.error || "Could not load notes.");
        setSnapshot({ result: data, key });
        setError("");
      })
      .catch((cause) => {
        if (!controller.signal.aborted)
          setError(
            cause instanceof Error ? cause.message : "Could not load notes.",
          );
      });
    return () => controller.abort();
  }, [folder, view, page, refresh, group, enabled, key]);
  return {
    result: snapshot?.result ?? null,
    loading: snapshot?.key !== key,
    error,
    page,
    setPage,
  };
}

function Pagination({
  page,
  pages,
  setPage,
}: {
  page: number;
  pages: number;
  setPage: (page: number) => void;
}) {
  if (pages === 1 && page === 1) return null;
  return (
    <div className="flex items-center justify-center gap-2 py-3">
      <Button
        size="sm"
        variant="outline"
        disabled={page === 1}
        onClick={() => setPage(page - 1)}
      >
        Previous
      </Button>
      <span className="text-xs text-muted-foreground">
        Page {page} of {pages}
      </span>
      <Button
        size="sm"
        variant="outline"
        disabled={page >= pages}
        onClick={() => setPage(page + 1)}
      >
        Next
      </Button>
    </div>
  );
}

function Value({
  row,
  field,
  busy,
  change,
}: {
  row: CollectionRow;
  field: PropertyDef;
  busy: boolean;
  change: (row: CollectionRow, name: string, value: PropValue) => void;
}) {
  const value = row.properties[field.name];
  const id = `collection-${row.id}-${field.name}`;
  if (field.type === "checkbox" && (value === undefined || typeof value === "boolean"))
    return (
      <Checkbox
        id={id}
        aria-label={`${row.title} ${field.name}`}
        disabled={busy}
        checked={value === true}
        onCheckedChange={(checked) => change(row, field.name, checked)}
      />
    );
  if (field.type === "select" && (value === undefined || typeof value === "string"))
    return (
      <NativeSelect
        className="max-w-full [&_select]:truncate [&_select]:border-transparent [&_select]:bg-muted [&_select]:pl-2 [&_select]:hover:bg-accent"
        id={id}
        aria-label={`${row.title} ${field.name}`}
        disabled={busy}
        value={typeof value === "string" ? value : ""}
        onChange={(event) => change(row, field.name, event.target.value)}
      >
        <NativeSelectOption value="">No value</NativeSelectOption>
        {typeof value === "string" &&
          value &&
          !field.options?.includes(value) && (
            <NativeSelectOption value={value}>
              {value} (previous value)
            </NativeSelectOption>
          )}
        {field.options?.map((option) => (
          <NativeSelectOption key={option} value={option}>
            {option}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    );
  return (
    <span className="px-2 text-sm wrap-anywhere">
      {Array.isArray(value)
        ? value.join(", ")
        : value === undefined
          ? "—"
          : String(value)}
    </span>
  );
}

type RowsProps = {
  collection: Collection;
  view: CollectionView;
  refresh: number;
  pending: ReadonlySet<string>;
  change: (row: CollectionRow, name: string, value: PropValue) => void;
};

function BoardColumn({
  group,
  create,
  ...props
}: RowsProps & {
  group: CollectionResult["groups"][number];
  create: (value?: string) => void;
}) {
  const element = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    if (element.current) observer.observe(element.current);
    return () => observer.disconnect();
  }, []);
  const { result, error, page, setPage, loading } = useRows(
    props.collection.folder,
    props.view.id,
    props.refresh,
    group.id,
    visible,
  );
  const fields = props.collection.fields.filter((field) =>
    props.view.fields.includes(field.name),
  );
  return (
    <section
      ref={element}
      aria-label={group.label}
      className="w-72 shrink-0 rounded-lg bg-muted/40 p-3"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium">
          {group.label}{" "}
          <span className="ml-1 text-xs text-muted-foreground">
            {group.count}
          </span>
        </h2>
        {group.id !== "other" && (
          <Button
            size="sm"
            variant="ghost"
            aria-label={`New note in ${group.label}`}
            onClick={() => create(group.value)}
          >
            +
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {result?.rows.map((row) => (
        <article
          key={row.id}
          className="mb-2 grid min-w-0 gap-0.5 rounded-md border border-border bg-background p-3"
        >
          <Link
            className="text-sm font-medium hover:underline"
            href={`/app/note/${row.id}`}
          >
            {row.title}
          </Link>
          {fields.map((field) => (
            <PropertyRow key={field.name} label={field.name} type={field.type}
              htmlFor={["checkbox", "select"].includes(field.type) ? `collection-${row.id}-${field.name}` : undefined}>
              <Value
                row={row}
                field={field}
                busy={props.pending.has(row.id) || loading}
                change={props.change}
              />
            </PropertyRow>
          ))}
          {props.view.groupBy &&
            !fields.some((field) => field.name === props.view.groupBy) && (
              <PropertyRow label="Move to" type="select" htmlFor={`collection-${row.id}-${props.view.groupBy}`}>
                <Value
                  row={row}
                  field={props.collection.fields.find(
                    (field) => field.name === props.view.groupBy,
                  )!}
                  busy={props.pending.has(row.id) || loading}
                  change={props.change}
                />
              </PropertyRow>
            )}
        </article>
      ))}
      {result?.total === 0 && (
        <p className="py-3 text-xs text-muted-foreground">No notes.</p>
      )}
      {result && (
        <Pagination page={page} pages={result.pages} setPage={setPage} />
      )}
    </section>
  );
}

function Rows(props: RowsProps & { create: (value?: string) => void }) {
  const { result, error, page, setPage, loading } = useRows(
    props.collection.folder,
    props.view.id,
    props.refresh,
  );
  const fields = props.collection.fields.filter(
    (field) =>
      props.view.id === "all" || props.view.fields.includes(field.name),
  );
  if (error)
    return (
      <p role="alert" className="p-6 text-sm text-destructive">
        {error}
      </p>
    );
  if (!result)
    return <p className="p-6 text-sm text-muted-foreground">Loading notes…</p>;
  if (result.invalid)
    return (
      <p role="alert" className="p-6 text-sm text-muted-foreground">
        {result.invalid} You can still open All notes.
      </p>
    );
  if (props.view.layout === "board")
    return (
      <div className="flex min-h-0 flex-1 gap-3 overflow-auto p-4">
        {result.groups.map((group) => (
          <BoardColumn key={group.id} group={group} {...props} />
        ))}
      </div>
    );
  return (
    <div className="min-h-0 flex-1 overflow-auto p-4">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-border">
            <th className="min-w-52 px-3 py-2 font-medium">Title</th>
            {fields.map((field) => (
              <th key={field.name} className="min-w-36 px-3 py-2 font-medium">
                {field.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {result.rows.map((row) => (
            <tr key={row.id} className="border-b border-border/60">
              <td className="px-3 py-3">
                <Link className="hover:underline" href={`/app/note/${row.id}`}>
                  {row.title}
                </Link>
              </td>
              {fields.map((field) => (
                <td key={field.name} className="px-3 py-2">
                  <Value
                    row={row}
                    field={field}
                    busy={props.pending.has(row.id) || loading}
                    change={props.change}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {result.total === 0 && (
        <p className="p-6 text-center text-sm text-muted-foreground">
          No notes match this view.
        </p>
      )}
      <Pagination page={page} pages={result.pages} setPage={setPage} />
    </div>
  );
}

export function CollectionWorkspace({
  initial,
  initialView = "all",
}: {
  initial: Collection;
  initialView?: string;
}) {
  const router = useRouter();
  const [collection, setCollection] = useState(initial);
  const [selected, setSelected] = useState(initialView);
  const [editing, setEditing] = useState<{ view?: CollectionView } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [creating, setCreating] = useState<{ value?: string } | null>(null);
  const [title, setTitle] = useState("");
  const view =
    collection.views.find((item) => item.id === selected) ?? DEFAULT_VIEW;
  const saved = (next: Collection) => {
    setCollection(next);
    setRefresh((value) => value + 1);
  };
  function selectView(id: string) {
    setSelected(id);
    const params = new URLSearchParams({ folder: collection.folder });
    if (id !== "all") params.set("view", id);
    window.history.replaceState(null, "", `/app/collections?${params}`);
  }
  async function saveViews(views: CollectionView[], nextId: string) {
    setBusy(true);
    try {
      saved(await updateCollection({...collection, views}));
      selectView(nextId);
      setEditing(null);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not save the view.",
      );
    } finally {
      setBusy(false);
    }
  }
  const change = useCallback(
    async (row: CollectionRow, name: string, value: PropValue) => {
      setPending((current) => new Set(current).add(row.id));
      try {
        const response = await fetch(`/api/notes/${row.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            properties: { [name]: value },
            expected_revision: row.content_revision,
            collection: {folder:collection.folder,revision:collection.revision},
          }),
        });
        const data = await response.json();
        if (!response.ok)
          throw new Error(data.error || "Could not update the note.");
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : "Could not update the note.",
        );
      } finally {
        setPending((current) => {
          const next = new Set(current);
          next.delete(row.id);
          return next;
        });
        setRefresh((value) => value + 1);
      }
    },
    [collection.folder,collection.revision],
  );
  async function create() {
    setBusy(true);
    try {
      const properties =
        view.groupBy && creating?.value !== undefined
          ? { [view.groupBy]: creating.value }
          : {};
      const response = await fetch("/api/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          folder: collection.folder,
          properties,
        }),
      });
      const data = await response.json();
      if (!response.ok)
        throw new Error(data.error || "Could not create the note.");
      setCreating(null);
      if (view.filters.length)
        toast.message(
          "Note created. It will appear in this view when it matches the filters.",
        );
      router.push(`/app/note/${data.note.id}`);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not create the note.",
      );
    } finally {
      setBusy(false);
    }
  }
  const startCreate = (value?: string) => {
    setTitle("");
    setCreating({ value });
  };
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="border-b border-border px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="mr-auto truncate text-lg font-semibold">
            {collection.folder || "Vault"}
          </h1>
          <CollectionSettings collection={collection} onSaved={saved} />
          {collection.enabled && (
            <Button size="sm" onClick={() => startCreate()}>
              New note
            </Button>
          )}
        </div>
        {collection.enabled && (
          <nav
            aria-label="Collection views"
            className="mt-3 flex items-center gap-1 overflow-x-auto"
          >
            {[DEFAULT_VIEW, ...collection.views].map((item) => (
              <Button
                key={item.id}
                size="sm"
                variant={view.id === item.id ? "secondary" : "ghost"}
                aria-current={view.id === item.id ? "page" : undefined}
                onClick={() => selectView(item.id)}
              >
                {item.name}
              </Button>
            ))}
            <Button size="sm" variant="outline" onClick={() => setEditing({})}>
              Add view
            </Button>
            {view.id !== "all" && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setEditing({ view })}
              >
                Edit view
              </Button>
            )}
          </nav>
        )}
      </header>
      {collection.enabled ? (
        <Rows
          key={`${collection.revision}:${view.id}`}
          collection={collection}
          view={view}
          refresh={refresh}
          pending={pending}
          change={change}
          create={startCreate}
        />
      ) : (
        <p className="p-6 text-sm text-muted-foreground">
          Enable a collection to share properties and save views for the notes
          in this folder.
        </p>
      )}
      {editing && (
        <ViewDialog
          view={editing.view}
          fields={collection.fields}
          busy={busy}
          onClose={() => setEditing(null)}
          onSave={(next) =>
            void saveViews(
              [...collection.views.filter((item) => item.id !== next.id), next],
              next.id,
            )
          }
          onDelete={
            editing.view
              ? () =>
                  void saveViews(
                    collection.views.filter(
                      (item) => item.id !== editing.view!.id,
                    ),
                    "all",
                  )
              : undefined
          }
        />
      )}
      {creating && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) setCreating(null);
          }}
        >
          <DialogContent size="sm">
            <DialogHeader>
              <DialogTitle>New collection note</DialogTitle>
            </DialogHeader>
            <DialogBody>
              <label className="grid gap-1.5 text-sm">
                Title
                <Input
                  autoFocus
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && title.trim() && !busy)
                      void create();
                  }}
                />
              </label>
            </DialogBody>
            <DialogFooter>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => setCreating(null)}
              >
                Cancel
              </Button>
              <Button
                loading={busy}
                disabled={busy || !title.trim()}
                onClick={() => void create()}
              >
                Create note
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
