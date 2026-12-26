import { z } from "zod";
import { TASK_VIEWS } from "./tasks";

const list = z.string().max(4000).transform((value) => value.split(",").map((v) => v.trim()).filter(Boolean)).pipe(z.array(z.string().max(100)).max(30));

/** URL filters shared by the Tasks and Calendar endpoints. */
export const taskFilterSchema = z.object({
  view: z.enum(TASK_VIEWS).default("all"),
  project: z.string().uuid().optional(),
  folder: z.string().max(512).optional(),
  status: list.optional(),
  priority: list.optional(),
  completed: z.enum(["true", "false"]).transform((value) => value === "true").optional(),
});
