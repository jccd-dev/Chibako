import type { StatusGroup } from "@/features/tasks/workflow";

export type PastelTone = "slate" | "sky" | "mint" | "amber" | "rose" | "lavender";

export interface ToneClasses {
  /** Soft borderless pastel surface + accessible ink text for pills and tags. */
  pill: string;
  /** Pill trigger classes that beat shadcn SelectTrigger's `dark:bg-input/30` specificity. */
  pillTrigger: string;
  /** Saturated dot inside status pills and column headers. */
  dot: string;
  /** Subtle column drop-target tint. */
  columnTint: string;
  /** Tone-matched column drop-target ring. */
  columnRing: string;
  /** Active filter chip classes prefixed with `aria-pressed:` to beat Toggle's base active styling. */
  filterActive: string;
}

/** One size and fill for every Tasks toolbar control. The `dark:` fills beat the shared select and picker triggers. */
export const TOOLBAR_CONTROL =
  "h-8 pointer-coarse:h-11 gap-1.5 rounded-lg border-0 px-2.5 py-0 text-xs font-medium shadow-none transition-colors bg-[var(--task-tray)] dark:bg-[var(--task-tray)] text-muted-foreground hover:bg-[var(--task-surface)] dark:hover:bg-[var(--task-surface)] hover:text-foreground aria-expanded:bg-[var(--task-surface)] aria-expanded:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50";

/** Added while a control differs from its default. */
export const TOOLBAR_CONTROL_ACTIVE =
  "bg-[var(--task-surface)] dark:bg-[var(--task-surface)] text-foreground ring-1 ring-border/70 hover:ring-foreground/30";

export const PASTEL_TONE_CLASSES: Record<PastelTone, ToneClasses> = {
  slate: {
    pill: "bg-[var(--pastel-slate-bg)] text-[var(--pastel-slate-fg)]",
    pillTrigger: "bg-[var(--pastel-slate-bg)] text-[var(--pastel-slate-fg)] dark:bg-[var(--pastel-slate-bg)] hover:brightness-[0.96] dark:hover:bg-[var(--pastel-slate-bg)] dark:hover:brightness-110",
    dot: "bg-[var(--pastel-slate-dot)]",
    columnTint: "bg-[var(--pastel-slate-surface)]",
    columnRing: "ring-[var(--pastel-slate-dot)]/45",
    filterActive: "aria-pressed:bg-[var(--pastel-slate-bg)] aria-pressed:text-[var(--pastel-slate-fg)] aria-pressed:hover:bg-[var(--pastel-slate-bg)] aria-pressed:hover:brightness-[0.96] dark:aria-pressed:hover:brightness-110",
  },
  sky: {
    pill: "bg-[var(--pastel-sky-bg)] text-[var(--pastel-sky-fg)]",
    pillTrigger: "bg-[var(--pastel-sky-bg)] text-[var(--pastel-sky-fg)] dark:bg-[var(--pastel-sky-bg)] hover:brightness-[0.96] dark:hover:bg-[var(--pastel-sky-bg)] dark:hover:brightness-110",
    dot: "bg-[var(--pastel-sky-dot)]",
    columnTint: "bg-[var(--pastel-sky-surface)]",
    columnRing: "ring-[var(--pastel-sky-dot)]/45",
    filterActive: "aria-pressed:bg-[var(--pastel-sky-bg)] aria-pressed:text-[var(--pastel-sky-fg)] aria-pressed:hover:bg-[var(--pastel-sky-bg)] aria-pressed:hover:brightness-[0.96] dark:aria-pressed:hover:brightness-110",
  },
  mint: {
    pill: "bg-[var(--pastel-mint-bg)] text-[var(--pastel-mint-fg)]",
    pillTrigger: "bg-[var(--pastel-mint-bg)] text-[var(--pastel-mint-fg)] dark:bg-[var(--pastel-mint-bg)] hover:brightness-[0.96] dark:hover:bg-[var(--pastel-mint-bg)] dark:hover:brightness-110",
    dot: "bg-[var(--pastel-mint-dot)]",
    columnTint: "bg-[var(--pastel-mint-surface)]",
    columnRing: "ring-[var(--pastel-mint-dot)]/45",
    filterActive: "aria-pressed:bg-[var(--pastel-mint-bg)] aria-pressed:text-[var(--pastel-mint-fg)] aria-pressed:hover:bg-[var(--pastel-mint-bg)] aria-pressed:hover:brightness-[0.96] dark:aria-pressed:hover:brightness-110",
  },
  amber: {
    pill: "bg-[var(--pastel-amber-bg)] text-[var(--pastel-amber-fg)]",
    pillTrigger: "bg-[var(--pastel-amber-bg)] text-[var(--pastel-amber-fg)] dark:bg-[var(--pastel-amber-bg)] hover:brightness-[0.96] dark:hover:bg-[var(--pastel-amber-bg)] dark:hover:brightness-110",
    dot: "bg-[var(--pastel-amber-dot)]",
    columnTint: "bg-[var(--pastel-amber-surface)]",
    columnRing: "ring-[var(--pastel-amber-dot)]/45",
    filterActive: "aria-pressed:bg-[var(--pastel-amber-bg)] aria-pressed:text-[var(--pastel-amber-fg)] aria-pressed:hover:bg-[var(--pastel-amber-bg)] aria-pressed:hover:brightness-[0.96] dark:aria-pressed:hover:brightness-110",
  },
  rose: {
    pill: "bg-[var(--pastel-rose-bg)] text-[var(--pastel-rose-fg)]",
    pillTrigger: "bg-[var(--pastel-rose-bg)] text-[var(--pastel-rose-fg)] dark:bg-[var(--pastel-rose-bg)] hover:brightness-[0.96] dark:hover:bg-[var(--pastel-rose-bg)] dark:hover:brightness-110",
    dot: "bg-[var(--pastel-rose-dot)]",
    columnTint: "bg-[var(--pastel-rose-surface)]",
    columnRing: "ring-[var(--pastel-rose-dot)]/45",
    filterActive: "aria-pressed:bg-[var(--pastel-rose-bg)] aria-pressed:text-[var(--pastel-rose-fg)] aria-pressed:hover:bg-[var(--pastel-rose-bg)] aria-pressed:hover:brightness-[0.96] dark:aria-pressed:hover:brightness-110",
  },
  lavender: {
    pill: "bg-[var(--pastel-lavender-bg)] text-[var(--pastel-lavender-fg)]",
    pillTrigger: "bg-[var(--pastel-lavender-bg)] text-[var(--pastel-lavender-fg)] dark:bg-[var(--pastel-lavender-bg)] hover:brightness-[0.96] dark:hover:bg-[var(--pastel-lavender-bg)] dark:hover:brightness-110",
    dot: "bg-[var(--pastel-lavender-dot)]",
    columnTint: "bg-[var(--pastel-lavender-surface)]",
    columnRing: "ring-[var(--pastel-lavender-dot)]/45",
    filterActive: "aria-pressed:bg-[var(--pastel-lavender-bg)] aria-pressed:text-[var(--pastel-lavender-fg)] aria-pressed:hover:bg-[var(--pastel-lavender-bg)] aria-pressed:hover:brightness-[0.96] dark:aria-pressed:hover:brightness-110",
  },
};

const GROUP_FALLBACK_TONES: Record<StatusGroup, readonly PastelTone[]> = {
  todo: ["slate", "lavender", "sky"],
  doing: ["sky", "amber", "lavender"],
  done: ["mint", "sky", "lavender"],
};

/** Maps a task status label + workflow group to a consistent, accessible pastel tone. */
export function statusTone(label: string, group?: StatusGroup | null, ordinalInGroup = 0): PastelTone {
  const lower = label.trim().toLowerCase();
  if (/block|stuck|fail|damage|cancel|reject|urgent|error|overdue/.test(lower)) return "rose";
  if (/review|wait|hold|qa|approval|pending|demo|check|triage/.test(lower)) return "amber";
  if (/plan|idea|backlog|design|draft|research|question|discovery/.test(lower)) return "lavender";
  if (/done|ship|live|complete|won|answer|resolved|closed|ready/.test(lower)) return "mint";
  if (/progress|doing|active|ongoing|running|build|dev|working/.test(lower)) return "sky";
  if (group) {
    const palette = GROUP_FALLBACK_TONES[group];
    return palette[Math.abs(ordinalInGroup) % palette.length];
  }
  return "slate";
}

/** Maps a priority value to a semantic pastel tone. */
export function priorityTone(priority: string): PastelTone {
  const lower = priority.trim().toLowerCase();
  if (/urgent|critical|high|p0|p1|blocker/.test(lower)) return "rose";
  if (/medium|med|normal|moderate|p2/.test(lower)) return "amber";
  if (/low|minor|trivial|p3|p4/.test(lower)) return "mint";
  return "lavender";
}

/** Returns true when an ISO YYYY-MM-DD task date (or end_date) is strictly before today in local time. */
export function isPastDueDate(date: string, endDate?: string, todayIso?: string): boolean {
  const effective = endDate && endDate > date ? endDate : date;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(effective)) return false;
  const today = todayIso ?? formatLocalIsoDate(new Date());
  return effective < today;
}

export function formatLocalIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
