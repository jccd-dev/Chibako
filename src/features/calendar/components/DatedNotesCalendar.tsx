"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ComponentProps, type PointerEvent as ReactPointerEvent } from "react";
import Link from "next/link";
import type { NoteSummary } from "@/lib/notes";
import { NextMonthButton, getDefaultClassNames } from "react-day-picker";
import { DragOverlay } from "@/components/dnd/DragOverlay";
import { coversDate, dateToNoteDate, datedNotes, noteDateToDate, type DatedNote, type DragMode, type NoteDateRange } from "@/features/calendar/note-dates";
import { useRangeDrag, type RangeDrag } from "@/features/calendar/use-range-drag";
import { Calendar, CalendarDayButton } from "@/components/ui/calendar";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const defaultClassNames = getDefaultClassNames();
/** Pills start below the date row; each lane is a 16px pill plus a 2px gap. */
const PILL_TOP_PX = 22;
const LANE_PX = 18;

interface SpanEntry {
  note: DatedNote;
  lane: number;
}

interface CalendarGridContextValue {
  compact: boolean;
  dated: DatedNote[];
  spans: SpanEntry[];
  laneCap: number;
  band: { from: Date; to: Date } | undefined;
  drag: RangeDrag | null;
  onOpenNote?: (id: string) => void;
  canReschedule: boolean;
  startDrag: (event: ReactPointerEvent, note: DatedNote, mode: DragMode) => void;
  isDragClick: () => boolean;
  goToToday: () => void;
}

const CalendarGridContext = createContext<CalendarGridContextValue | null>(null);

/** Greedy lane per dated Note so a span keeps one row across the days it covers. */
function spanLanes(notes: DatedNote[]): SpanEntry[] {
  const lanes: string[] = [];
  return [...notes]
    .sort((a, b) => a.date.localeCompare(b.date) || b.endDate.localeCompare(a.endDate))
    .map((note) => {
      let lane = lanes.findIndex((end) => end < note.date);
      if (lane === -1) lane = lanes.length;
      lanes[lane] = note.endDate;
      return { note, lane };
    });
}

function formatShortDate(value: string): string {
  return noteDateToDate(value).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function formatPreviewRange(range: NoteDateRange): { label: string; days: number } {
  const end = range.end_date ?? range.date;
  const days = Math.round((noteDateToDate(end).getTime() - noteDateToDate(range.date).getTime()) / 86_400_000) + 1;
  if (end === range.date) return { label: formatShortDate(range.date), days: 1 };
  return { label: `${formatShortDate(range.date)} – ${formatShortDate(end)}`, days };
}

/** Module-level stable button so react-day-picker never remounts navigation on re-render. */
function CalendarNextMonthButton(props: ComponentProps<typeof NextMonthButton>) {
  const ctx = useContext(CalendarGridContext);
  return (
    <>
      <Button type="button" variant="outline" onClick={ctx?.goToToday}>Today</Button>
      <NextMonthButton {...props} />
    </>
  );
}

/**
 * Module-level stable DayButton so react-day-picker keeps day cells mounted across
 * drag hovers and state updates instead of tearing down and recreating the 42-cell grid.
 */
function CalendarDayCell({ day, modifiers, ...props }: ComponentProps<typeof CalendarDayButton>) {
  const ctx = useContext(CalendarGridContext);
  if (!ctx) return <CalendarDayButton day={day} modifiers={modifiers} {...props} />;

  const { compact, dated, spans, laneCap, band, drag, onOpenNote, canReschedule, startDrag, isDragClick } = ctx;
  const date = dateToNoteDate(day.date);
  const count = dated.filter((note) => coversDate(note, date)).length;
  const daySpans = spans.filter(({ note }) => coversDate(note, date));
  const dateLabel = day.date.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
  const label = `${dateLabel}${count ? `, ${count} Note${count === 1 ? "" : "s"}` : ""}`;

  if (compact) {
    // One muted fill for the Note's date or range; today is a dot so it never competes with that fill.
    return (
      <CalendarDayButton
        day={day}
        modifiers={modifiers}
        {...props}
        className={cn(
          props.className,
          "data-[selected-single=true]:text-foreground",
          band ? "data-[selected-single=true]:bg-transparent" : "data-[selected-single=true]:bg-primary/15",
          modifiers.today && "font-semibold",
        )}
        aria-label={modifiers.today ? `Today, ${label}` : label}
      >
        {day.date.getDate()}
        {modifiers.today && <span aria-hidden="true" className="absolute bottom-0.5 size-1 rounded-full bg-primary opacity-100!" />}
      </CalendarDayButton>
    );
  }

  const visible = daySpans.filter(({ lane }) => lane < laneCap);
  const hidden = daySpans.length - visible.length;
  const lanes = visible.length ? Math.max(...visible.map(({ lane }) => lane)) + 1 : 0;

  const preview = drag?.preview ?? null;
  const previewEnd = preview ? (preview.end_date ?? preview.date) : null;
  const isDropTarget = Boolean(preview && previewEnd && date >= preview.date && date <= previewEnd);

  return (
    <>
      <CalendarDayButton
        day={day}
        modifiers={modifiers}
        {...props}
        data-note-date={date}
        data-drop-target={isDropTarget ? "true" : undefined}
        // The cell stays unfilled when selected so pills remain readable; during a drag, target cells illuminate cleanly.
        className={cn(
          props.className,
          "aspect-auto h-full items-stretch justify-start overflow-hidden rounded-none p-1 text-left transition-colors duration-100 motion-reduce:transition-none",
          "data-[selected-single=true]:bg-transparent data-[selected-single=true]:text-foreground",
          isDropTarget && "bg-primary/12! ring-1 ring-inset ring-primary/65",
        )}
        aria-label={modifiers.today ? `Today, ${label}` : label}
      >
        {/* A compact date row leaves the cell height to pills; overflow shows as "+N" beside the date. */}
        <span className="flex h-4 w-full items-center justify-between gap-1 text-xs! leading-4 opacity-100!">
          {/* Today and the selected day are marked by a dot, so the date never grows. */}
          <span className={cn(
            "flex items-center gap-1 pl-0.5 font-medium tabular-nums",
            modifiers.today && "font-semibold text-primary",
            modifiers.selected && !modifiers.today && "font-semibold text-foreground",
            isDropTarget && "font-semibold text-primary",
          )}>
            {day.date.getDate()}
            {(modifiers.today || modifiers.selected) && (
              <span aria-hidden="true" className={cn("size-1.5 rounded-full", modifiers.today ? "bg-primary" : "bg-foreground")} />
            )}
          </span>
          {hidden > 0 && (
            <span aria-hidden="true" className="pr-0.5 text-[10px] font-medium text-muted-foreground tabular-nums">+{hidden}<span className="hidden sm:inline"> more</span></span>
          )}
        </span>
      </CalendarDayButton>

      {/* Pills sit beside the day button because links cannot nest inside a button. */}
      <div className="pointer-events-none absolute inset-x-0 top-[22px] z-20 flex flex-col gap-0.5">
        {Array.from({ length: lanes }, (_, lane) => {
          const span = visible.find((entry) => entry.lane === lane);
          const { note } = span ?? {};
          // One pill per week row: drawn from its first day in the row, spacers elsewhere keep lanes aligned.
          if (!note || (note.date !== date && day.date.getDay() !== 0)) return <span key={lane} className="h-4 shrink-0" />;
          const isStart = note.date === date;
          const daysToEnd = Math.round((noteDateToDate(note.endDate).getTime() - day.date.getTime()) / 86_400_000) + 1;
          const daysLeftInWeek = 7 - day.date.getDay();
          const cells = Math.min(daysToEnd, daysLeftInWeek);
          const isEnd = daysToEnd <= daysLeftInWeek;
          const inset = (isStart ? 0.375 : 0) + (isEnd ? 0.375 : 0);
          const isBeingDragged = drag?.note.id === note.id;
          const handle = (edge: "start" | "end") => canReschedule && (
            <span
              aria-hidden="true"
              data-testid={`calendar-pill-${edge}`}
              onPointerDown={(event) => startDrag(event, note, edge)}
              className={cn(
                "group/edge absolute inset-y-0 flex w-3 cursor-ew-resize items-center justify-center",
                edge === "start" ? "left-0" : "right-0",
              )}
            >
              <span className="h-2.5 w-0.5 rounded-full bg-primary/0 transition-colors group-hover/pill:bg-primary/50 group-hover/edge:bg-primary" />
            </span>
          );
          return (
            <Link
              key={note.id}
              href={`/app/note/${note.id}`}
              draggable={false}
              onPointerDown={canReschedule ? ((event) => startDrag(event, note, "move")) : undefined}
              onClick={(event) => {
                if (isDragClick()) return event.preventDefault();
                if (onOpenNote) { event.preventDefault(); onOpenNote(note.id); }
              }}
              title={note.title}
              data-testid="calendar-pill"
              data-dragging={isBeingDragged ? "true" : undefined}
              style={{ width: `calc(${cells * 100}% + ${cells - 1}px - ${inset}rem)` }}
              className={cn(
                "group/pill pointer-events-auto relative h-4 shrink-0 truncate bg-primary/30 px-1.5 text-[11px] leading-4 font-medium text-foreground transition-[background-color,opacity] duration-100 select-none [-webkit-touch-callout:none] hover:bg-primary/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 motion-reduce:transition-none",
                // No browser panning from a pill, so touch drags keep their pointer stream.
                canReschedule && "cursor-grab touch-none",
                // Keep the original pill anchored in place as a subtle ghost instead of jumping before drop.
                isBeingDragged && (drag.copy
                  ? "ring-1 ring-primary/50"
                  : "opacity-35 outline-1 outline-dashed outline-primary/70"),
                // Rounded, inset ends mark where a range starts and stops; week continuations stay square and flush.
                isStart && "ml-1.5 rounded-l-sm",
                isEnd && "rounded-r-sm",
              )}
            >
              {isStart && handle("start")}
              {note.title}
              {isEnd && handle("end")}
            </Link>
          );
        })}
      </div>
    </>
  );
}

export function DatedNotesCalendar({ notes, selected, selectedEnd, onSelect, onMonthChange, onOpenNote, onReschedule, onDuplicate, compact = false }: {
  notes: NoteSummary[];
  selected: string;
  /** Inclusive end of the current Note's range, highlighted as a band. */
  selectedEnd?: string;
  onSelect: (date: string) => void;
  /** Called when the shown month changes by navigation. */
  onMonthChange?: (month: Date) => void;
  /** Open a span pill in place; without it, pills link to the Note page. */
  onOpenNote?: (id: string) => void;
  /** Enables dragging pills to move or resize their range. */
  onReschedule?: (id: string, range: NoteDateRange) => void;
  /** Enables Alt/Option-dragging a pill to drop a copy on the new range. */
  onDuplicate?: (id: string, range: NoteDateRange) => void;
  compact?: boolean;
}) {
  const selectedDate = noteDateToDate(selected);
  const [month, setShownMonth] = useState(selectedDate);
  const setMonth = (next: Date) => {
    setShownMonth(next);
    onMonthChange?.(next);
  };
  const { drag, start, overlayRef, isDragClick } = useRangeDrag(
    (id, range, copy) => copy ? onDuplicate?.(id, range) : onReschedule?.(id, range),
    Boolean(onDuplicate),
  );

  // Keep dated notes stable during drag so lanes never jump or reshuffle before drop.
  const dated = useMemo(() => datedNotes(notes), [notes]);

  // As many pill lanes as fit the measured cell; the rest collapse into the "+N" count.
  const rootRef = useRef<HTMLDivElement>(null);
  const [laneCap, setLaneCap] = useState(3);
  useEffect(() => {
    const root = rootRef.current;
    if (compact || !root) return;
    const observer = new ResizeObserver(() => {
      const cell = root.querySelector<HTMLElement>("[data-note-date]");
      if (cell) setLaneCap(Math.max(1, Math.floor((cell.clientHeight - PILL_TOP_PX) / LANE_PX)));
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, [compact]);
  const spans = useMemo(() => compact ? [] : spanLanes(dated), [compact, dated]);
  const band = selectedEnd && selectedEnd > selected
    ? { from: selectedDate, to: noteDateToDate(selectedEnd) }
    : undefined;

  const [previousSelected, setPreviousSelected] = useState(selected);
  if (previousSelected !== selected) {
    setPreviousSelected(selected);
    setShownMonth(selectedDate);
  }

  // Full-bleed month grid: columns share the pane width, week tracks share the
  // pane height, hairlines draw the cell structure, dates anchor top-left.
  const stretchClassNames = compact ? { today: "text-foreground" } : {
    months: cn(defaultClassNames.months, "relative h-full w-full flex flex-col"),
    month: cn(defaultClassNames.month, "flex h-full w-full flex-col gap-2"),
    month_caption: cn(defaultClassNames.month_caption, "flex h-9 w-full shrink-0 items-center justify-center px-(--cell-size) pointer-coarse:h-11"),
    // Today sits in the nav beside the next arrow; the previous arrow keeps the left edge.
    nav: cn(defaultClassNames.nav, "absolute inset-x-0 top-0 flex w-full items-center justify-end gap-1"),
    button_previous: cn(buttonVariants({ variant: "ghost" }), "mr-auto size-9 p-0 select-none aria-disabled:opacity-50", defaultClassNames.button_previous),
    button_next: cn(buttonVariants({ variant: "ghost" }), "size-9 p-0 select-none aria-disabled:opacity-50", defaultClassNames.button_next),
    month_grid: cn(defaultClassNames.month_grid, "flex min-h-0 w-full flex-1 flex-col"),
    weeks: cn(defaultClassNames.weeks, "flex min-h-0 w-full flex-1 flex-col"),
    weekdays: cn(defaultClassNames.weekdays, "flex w-full border-b border-border pb-1"),
    weekday: cn(defaultClassNames.weekday, "min-w-0 flex-1 text-center text-xs font-medium"),
    week: cn(defaultClassNames.week, "flex min-h-(--cell-size) w-full flex-1"),
    day: cn(defaultClassNames.day, "relative flex-1 min-h-0 min-w-0 border-b border-r border-border first:border-l"),
    today: "bg-transparent",
  };

  const goToToday = () => {
    const today = new Date();
    setMonth(today);
    onSelect(dateToNoteDate(today));
  };

  const calendarComponents = useMemo(
    () => (compact ? { DayButton: CalendarDayCell } : { DayButton: CalendarDayCell, NextMonthButton: CalendarNextMonthButton }),
    [compact],
  );

  const gridContext: CalendarGridContextValue = {
    compact,
    dated,
    spans,
    laneCap,
    band,
    drag,
    onOpenNote,
    canReschedule: Boolean(onReschedule),
    startDrag: start,
    isDragClick,
    goToToday,
  };

  const previewMeta = drag?.preview ? formatPreviewRange(drag.preview) : null;
  const moveOverlayWidth = 220;

  const calendar = (
    <CalendarGridContext.Provider value={gridContext}>
      <Calendar
        mode="single"
        fixedWeeks={!compact}
        month={month}
        onMonthChange={setMonth}
        selected={selectedDate}
        modifiers={band && { band, bandStart: band.from, bandEnd: band.to }}
        modifiersClassNames={{
          // Square inner corners so the band reads as one continuous span.
          band: "rounded-none! bg-primary/15",
          bandStart: "rounded-l-(--cell-radius)!",
          bandEnd: "rounded-r-(--cell-radius)!",
        }}
        onSelect={(date) => {
          if (!date) return;
          setMonth(date);
          onSelect(dateToNoteDate(date));
        }}
        className={cn(
          compact
            ? "w-full rounded-lg border p-1 [--cell-size:1.75rem]"
            : "mx-auto h-full w-full max-w-6xl p-0 [--cell-radius:0] [--cell-size:clamp(2.75rem,min(6.5vw,7vh),4.5rem)]"
        )}
        classNames={stretchClassNames}
        components={calendarComponents}
      />
      <DragOverlay active={Boolean(drag)} overlayRef={overlayRef}>
        {drag && (drag.mode === "move" ? (
          <div
            style={{ width: moveOverlayWidth }}
            className={cn(
              "flex flex-col gap-0.5 rounded-md border bg-popover/95 px-2.5 py-1.5 shadow-lg backdrop-blur-xs",
              drag.copy ? "border-primary border-dashed ring-1 ring-primary/30" : "border-primary/45 ring-1 ring-primary/20",
            )}
          >
            <div className="flex items-center gap-1.5">
              <span aria-hidden="true" className="h-3 w-1 shrink-0 rounded-full bg-primary" />
              <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
                {drag.note.title}
              </span>
              {drag.copy && (
                <span className="shrink-0 rounded bg-primary/15 px-1 py-0.2 text-[10px] font-semibold text-primary">
                  Copy
                </span>
              )}
            </div>
            <div className="pl-2.5 text-[11px] font-medium tabular-nums text-muted-foreground">
              {previewMeta ? (
                <span>
                  {previewMeta.label}
                  {previewMeta.days > 1 ? ` · ${previewMeta.days}d` : ""}
                </span>
              ) : (
                <span>Drop on a day</span>
              )}
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 rounded-md border border-primary/45 bg-popover/95 px-2.5 py-1 text-xs font-medium tabular-nums text-foreground shadow-md ring-1 ring-primary/20 backdrop-blur-xs">
            <span className="size-1.5 rounded-full bg-primary" />
            <span>
              {previewMeta
                ? `${previewMeta.label} · ${previewMeta.days}d`
                : "Resize range"}
            </span>
          </div>
        ))}
      </DragOverlay>
    </CalendarGridContext.Provider>
  );
  if (compact) return calendar;
  return (
    <div ref={rootRef} className="relative flex h-full w-full min-h-0">
      {calendar}
    </div>
  );
}
