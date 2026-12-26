"use client";

import { useState } from "react";
import type { PropertyDef } from "@/lib/property-types";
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
import { DEFAULT_VIEW, validateView, type CollectionView } from "../view-types";

export function ViewDialog({
  view,
  fields,
  busy,
  onClose,
  onSave,
  onDelete,
}: {
  view?: CollectionView;
  fields: PropertyDef[];
  busy: boolean;
  onClose: () => void;
  onSave: (view: CollectionView) => void;
  onDelete?: () => void;
}) {
  const [draft, setDraft] = useState<CollectionView>(
    () =>
      view ? {...view, fields:view.fields.filter(name=>fields.some(f=>f.name===name)),
        sort:fields.some(f=>f.name===view.sort)?view.sort:"title"} :
        { ...DEFAULT_VIEW, id: crypto.randomUUID(), name: "New view" },
  );
  const error = validateView(draft, fields);
  const setFilter = (
    index: number,
    change: Partial<CollectionView["filters"][number]>,
  ) =>
    setDraft({
      ...draft,
      filters: draft.filters.map((filter, i) =>
        i === index ? { ...filter, ...change } : filter,
      ),
    });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{view ? "Edit view" : "Create view"}</DialogTitle>
        </DialogHeader>
        <DialogBody>
        <label className="grid gap-1 text-sm">
          View name
          <Input
            value={draft.name}
            maxLength={80}
            onChange={(event) =>
              setDraft({ ...draft, name: event.target.value })
            }
          />
        </label>
        <label className="grid gap-1 text-sm">
          Layout
          <NativeSelect
            value={draft.layout}
            onChange={(event) =>
              setDraft({
                ...draft,
                layout: event.target.value as CollectionView["layout"],
              })
            }
          >
            <NativeSelectOption value="table">Table</NativeSelectOption>
            <NativeSelectOption value="board">Board</NativeSelectOption>
          </NativeSelect>
        </label>
        {draft.layout === "board" && (
          <label className="grid gap-1 text-sm">
            Group by
            <NativeSelect
              value={draft.groupBy ?? ""}
              onChange={(event) =>
                setDraft({ ...draft, groupBy: event.target.value })
              }
            >
              <NativeSelectOption value="">Choose a field</NativeSelectOption>
              {fields
                .filter((field) => field.type === "select")
                .map((field) => (
                  <NativeSelectOption key={field.name} value={field.name}>
                    {field.name}
                  </NativeSelectOption>
                ))}
            </NativeSelect>
          </label>
        )}
        <fieldset className="flex flex-wrap gap-3">
          <legend className="mb-2 text-sm font-medium">Visible fields</legend>
          {fields.map((field) => (
            <label key={field.name} className="flex items-center gap-1 text-sm">
              <Checkbox
                checked={draft.fields.includes(field.name)}
                onCheckedChange={(checked) =>
                  setDraft({
                    ...draft,
                    fields: checked
                      ? [...draft.fields, field.name]
                      : draft.fields.filter((name) => name !== field.name),
                  })
                }
              />
              {field.name}
            </label>
          ))}
        </fieldset>
        <div className="flex gap-2">
          <label className="grid flex-1 gap-1 text-sm">
            Sort by
            <NativeSelect
              value={draft.sort}
              onChange={(event) =>
                setDraft({ ...draft, sort: event.target.value })
              }
            >
              <NativeSelectOption value="title">Title</NativeSelectOption>
              {fields.map((field) => (
                <NativeSelectOption key={field.name} value={field.name}>
                  {field.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </label>
          <label className="grid gap-1 text-sm">
            Order
            <NativeSelect
              value={draft.dir}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  dir: event.target.value as CollectionView["dir"],
                })
              }
            >
              <NativeSelectOption value="asc">Ascending</NativeSelectOption>
              <NativeSelectOption value="desc">Descending</NativeSelectOption>
            </NativeSelect>
          </label>
        </div>
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">
            Match all filters
          </legend>
          {draft.filters.map((filter, index) => {
            const field = fields.find((item) => item.name === filter.field);
            return (
              <div key={index} className="flex flex-wrap gap-2">
                <NativeSelect
                  aria-label={`Filter ${index + 1} field`}
                  value={filter.field}
                  onChange={(event) =>
                    setFilter(index, {
                      field: event.target.value,
                      operator: "empty",
                      value: undefined,
                    })
                  }
                >
                  <NativeSelectOption value="">
                    Choose a field
                  </NativeSelectOption>
                  {fields.map((item) => (
                    <NativeSelectOption key={item.name} value={item.name}>
                      {item.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <NativeSelect
                  aria-label={`Filter ${index + 1} condition`}
                  value={filter.operator}
                  onChange={(event) =>
                    setFilter(index, {
                      operator: event.target.value as "is" | "any" | "empty",
                      value:
                        field?.type === "checkbox"
                          ? true
                          : (field?.options?.[0] ?? ""),
                    })
                  }
                >
                  <NativeSelectOption value="empty">
                    Is empty
                  </NativeSelectOption>
                  {(field?.type === "select" || field?.type === "checkbox") && (
                    <NativeSelectOption value="is">Is</NativeSelectOption>
                  )}
                  {field?.type === "select" && (
                    <NativeSelectOption value="any">
                      Is any of
                    </NativeSelectOption>
                  )}
                </NativeSelect>
                {filter.operator !== "empty" &&
                  (field?.type === "checkbox" ? (
                    <NativeSelect
                      aria-label={`Filter ${index + 1} value`}
                      value={String(filter.value)}
                      onChange={(event) =>
                        setFilter(index, {
                          value: event.target.value === "true",
                        })
                      }
                    >
                      <NativeSelectOption value="true">
                        Checked
                      </NativeSelectOption>
                      <NativeSelectOption value="false">
                        Unchecked
                      </NativeSelectOption>
                    </NativeSelect>
                  ) : filter.operator === "any" ? (
                    <div className="flex flex-wrap gap-2">
                      {field?.options?.map((option) => (
                        <label
                          key={option}
                          className="flex items-center gap-1 text-sm"
                        >
                          <Checkbox
                            checked={
                              Array.isArray(filter.value) &&
                              filter.value.includes(option)
                            }
                            onCheckedChange={(checked) => {
                              const values = Array.isArray(filter.value)
                                ? filter.value
                                : [];
                              setFilter(index, {
                                value: checked
                                  ? [...values, option]
                                  : values.filter((value) => value !== option),
                              });
                            }}
                          />
                          {option}
                        </label>
                      ))}
                    </div>
                  ) : (
                    <NativeSelect
                      aria-label={`Filter ${index + 1} value`}
                      value={
                        typeof filter.value === "string" ? filter.value : ""
                      }
                      onChange={(event) =>
                        setFilter(index, { value: event.target.value })
                      }
                    >
                      {field?.options?.map((option) => (
                        <NativeSelectOption key={option} value={option}>
                          {option}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  ))}
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Remove filter ${index + 1}`}
                  onClick={() =>
                    setDraft({
                      ...draft,
                      filters: draft.filters.filter((_, i) => i !== index),
                    })
                  }
                >
                  Remove
                </Button>
              </div>
            );
          })}
          <Button
            variant="outline"
            size="sm"
            disabled={draft.filters.length >= 20}
            onClick={() =>
              setDraft({
                ...draft,
                filters: [
                  ...draft.filters,
                  { field: fields[0]?.name ?? "", operator: "empty" },
                ],
              })
            }
          >
            Add filter
          </Button>
        </fieldset>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        </DialogBody>
        <DialogFooter>
          {onDelete && (
            <Button variant="destructive" className="sm:mr-auto" disabled={busy} onClick={onDelete}>
              Delete view
            </Button>
          )}
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={busy}
            disabled={busy || !!error || !draft.name.trim()}
            onClick={() => onSave({ ...draft, name: draft.name.trim() })}
          >
            Save view
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
