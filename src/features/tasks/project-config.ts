import { z } from "zod";
import { TASK_KEYS } from "./workflow";

const line = z.string().trim().min(1).max(100).regex(/^[^\r\n",\\]+$/, "Labels cannot contain line breaks, quotes, commas or backslashes.");

export const projectConfigSchema = z.object({
  statuses: z.array(z.object({ name: line, group: z.enum(["todo", "doing", "done"]) }).strict()).min(1).max(30),
  fields: z.array(z.object({
    name: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/).refine((name) => !TASK_KEYS.includes(name), "Choose a field name that is not a task property."),
    type: z.enum(["string", "number", "checkbox", "date", "select"]),
    options: z.array(line).min(1).max(50).optional(),
  }).strict().refine((field) => (field.type === "select") === Boolean(field.options), "Only select fields have options, and they need at least one.")).max(30),
}).strict().refine((config) => new Set(config.statuses.map((s) => s.name)).size === config.statuses.length, "Status names must be unique.")
  .refine((config) => new Set(config.fields.map((f) => f.name)).size === config.fields.length, "Field names must be unique.");

export type ProjectConfigInput = z.infer<typeof projectConfigSchema>;
