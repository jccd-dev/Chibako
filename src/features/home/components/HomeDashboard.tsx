"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { IconArrowUp, IconMessageCircle, IconMicrophoneOff, IconX, IconWaveSine } from "@tabler/icons-react";
import { NoteLink } from "@/components/NoteLink";
import type { NoteSummary, SearchResult } from "@/lib/notes";
import type { FinanceAttentionItem } from "@/features/finance/overview-types";
import { formatCompactPHP, formatPHP } from "@/features/finance/presentation";
import { dateToNoteDate, noteDateToDate } from "@/features/calendar/note-dates";
import { TaskDrawer } from "@/features/calendar/components/TaskDrawer";
import { isTask } from "@/features/calendar/task-folder";
import { isDone, summarizeHome, type HomeContext, type HomeSummary } from "../home-summary";
import { openCommandPalette } from "@/components/layout/CommandPalette";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useHydrated } from "@/lib/use-hydrated";
import { BrainMap, type Source } from "./BrainMap";
import styles from "./HomeDashboard.module.css";

export interface HomeFinance {
  netCents: number;
  spendableCents: number;
  owedToMeCents: number;
  debtCents: number;
  monthIncomeCents: number;
  monthSpendingCents: number;
  /** Sum of this month's category limits; 0 when none is set. */
  monthLimitCents: number;
  attention: FinanceAttentionItem[];
  attentionTotal: number;
}

function greeting(hour: number) {
  if (hour >= 5 && hour < 12) return "Good morning";
  if (hour >= 12 && hour < 18) return "Good afternoon";
  return "Good evening";
}


const questions: Record<Source,string> = {
  Notes: "Resume my work", Tasks: "Plan my day", Calendar: "What’s on my calendar?",
  Finance: "Review spending", Memory: "Show recent memories", Graph: "How is my vault connected?",
};
type Turn = { question: string; source?: Source; results?: SearchResult[]; error?: boolean };

function NoteActivity({ days }: { days: HomeSummary["creationDays"] }) {
  const [expanded, setExpanded] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const peak = Math.max(1, ...days.map(day => day.count));
  const chart = (
    <svg viewBox="0 0 350 130" role="img" aria-label="Notes created each day for the last seven days">
      {days.map(({ date, count }, i) => {
        const height = count / peak * 72;
        const label = noteDateToDate(date).toLocaleDateString("en-US", { weekday: "short" });
        return (
          <g key={date} transform={`translate(${25 + 50 * i},0)`} textAnchor="middle" fontSize="13" fill="currentColor">
            <rect x="-15" y={99-height} width="30" height={height+2} rx="3" fill="var(--brand)" />
            <text y={91-height}>{count}</text>
            <text y="121">{label}</text>
          </g>
        );
      })}
    </svg>
  );
  return (
    <Dialog
      open={expanded}
      onOpenChange={(next) => {
        setExpanded(next);
        if (!next) triggerRef.current?.focus({ preventScroll: true });
      }}
    >
      <DialogTrigger render={<button ref={triggerRef} className={styles.chart} aria-label="Expand note activity" />}>
        {chart}
      </DialogTrigger>
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle>Note activity</DialogTitle>
          <DialogDescription>New notes over seven days</DialogDescription>
        </DialogHeader>
        <DialogBody className="pb-5">{chart}</DialogBody>
      </DialogContent>
    </Dialog>
  );
}

function noteList(items: { id: string; title: string }[]) {
  return <ul>{items.map(item => <li key={item.id}><NoteLink noteId={item.id}>{item.title}</NoteLink></li>)}</ul>;
}

export function HomeDashboard({ notes, vault, finance, context }: {
  notes: NoteSummary[];
  vault: { folders: number; links: number };
  finance: HomeFinance | null;
  context: HomeContext;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [now, setNow] = useState<Date | null>(null);
  if (hydrated && now === null) setNow(new Date());
  const [drawer, setDrawer] = useState({ open: false, noteId: null as string | null, key: 0 });
  const openNote = (noteId: string | null) => setDrawer((d) => ({ open: true, noteId, key: d.key + 1 }));

  useEffect(() => {
    // Re-read the vault and the clock: Home may sit open across edits elsewhere and past midnight.
    const onChange = () => { setNow(new Date()); router.refresh(); };
    window.addEventListener("chibako:notes-changed", onChange);
    window.addEventListener("focus", onChange);
    return () => {
      window.removeEventListener("chibako:notes-changed", onChange);
      window.removeEventListener("focus", onChange);
    };
  }, [router]);

  const today = now ? dateToNoteDate(now) : null;
  const summary = useMemo(() => (today ? summarizeHome(notes, today, context) : null), [notes, today, context]);

  const [turns, setTurns] = useState<Turn[]>([]);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState(false);
  const thread = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) input.current?.focus({ preventScroll: true });
  }, [open]);
  useEffect(() => {
    const log = thread.current;
    if (open && log && log.lastElementChild) {
      log.scrollTop += log.lastElementChild.getBoundingClientRect().top - log.getBoundingClientRect().top - 16;
    }
  }, [turns, open, pending]);

  if (!summary || !today || !now) {
    return (
      <div className="mx-auto max-w-[1600px] px-4 py-4 sm:px-6">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Welcome back</h1>
      </div>
    );
  }

  const count = (n: number, noun: string) => `${n.toLocaleString("en-US")} ${noun}${n === 1 ? "" : "s"}`;
  const details = {
    Notes: count(summary.notes, "note"),
    Tasks: `${summary.dueToday} due today`,
    Calendar: `${count(summary.today.length, "item")} today`,
    Memory: summary.agent ? count(summary.memoryCount, "note") : "Off",
    Finance: finance ? formatCompactPHP(finance.spendableCents) : "Not set up",
    Graph: count(vault.links, "link"),
  };

  function close() {
    setOpen(false);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }

  function choose(source: Source, question = questions[source]) {
    setTurns(previous => [...previous, { question, source }]);
    setOpen(true);
  }

  async function submit() {
    const question = query.trim();
    if (!question || pending) return;
    setQuery("");
    const source = (Object.keys(questions) as Source[]).find(key =>
      [key, questions[key]].some(label => label.toLowerCase() === question.toLowerCase()));
    if (source) return choose(source, question);
    setOpen(true);
    setPending(true);
    const turn = { question };
    setTurns(previous => [...previous, turn]);
    let result: Turn;
    try {
      const response = await fetch("/api/search?q=" + encodeURIComponent(question));
      if (!response.ok) throw new Error();
      const data: { results: SearchResult[] } = await response.json();
      result = { question, results: data.results.slice(0, 6) };
    } catch {
      result = { question, error: true };
    }
    setTurns(previous => previous.map(item => item === turn ? result : item));
    setPending(false);
  }

  const agenda = (items: typeof summary.today) => (
    <ul>{items.slice(0, 8).map(note => (
      <li key={note.id}><button onClick={() => openNote(note.id)}>{note.title}</button>
        <small>{note.endDate < today ? "Overdue" : note.date <= today ? "Today" :
          noteDateToDate(note.date).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</small>
      </li>
    ))}</ul>
  );

  const answer = (turn: Turn): ReactNode => {
    switch (turn.source) {
      case "Notes": return <>
        <p>New this week <strong>{summary.createdThisWeek}</strong></p>
        <NoteActivity days={summary.creationDays} />
        {!!summary.quick.length && <><h3>Pinned and bookmarked</h3>{noteList(summary.quick.slice(0, 5))}</>}
        <h3>Recent notes</h3>{summary.recent.length ? noteList(summary.recent) : <p>No recent notes.</p>}
        <NoteLink noteId="new">New note</NoteLink>
      </>;
      case "Tasks": return <>
        <p>{count(summary.openTasks, "open task")}, {summary.overdue.length} overdue and {summary.dueToday} due today.</p>
        {agenda([...summary.overdue, ...summary.today.filter(note => isTask(note) && !isDone(note, context.projects)), ...summary.upcoming.filter(isTask)])}
        <h3>Tasks by status</h3>
        {summary.statuses.map(group => <Link key={group.status} className={styles.status}
          href={group.status ? `/app/tasks?status=${encodeURIComponent(group.status)}` : "/app/tasks"}>
          {group.status || "No status"} ({group.count})
          <span style={{width: group.count / summary.tasks * 100 + "%"}} />
        </Link>)}
        <Link href="/app/tasks">All tasks</Link>
      </>;
      case "Calendar": return <>
        <h3>Today</h3>{summary.today.length ? agenda(summary.today) : <p>Nothing scheduled today.</p>}
        <h3>Next six days</h3>{summary.upcoming.length ? agenda(summary.upcoming) : <p>Nothing coming up.</p>}
        <Link href="/app/calendar">Open calendar</Link>
      </>;
      case "Finance": return <>
        {finance ? <>
          <p>Net balance <strong>{formatPHP(finance.netCents)}</strong></p>
          <p>{formatPHP(finance.spendableCents)} available to spend. You owe {formatPHP(finance.debtCents)} and are owed {formatPHP(finance.owedToMeCents)}.</p>
          <h3>This month</h3>
          <p>Income {formatPHP(finance.monthIncomeCents)}<br/>Spent {formatPHP(finance.monthSpendingCents)}
            {finance.monthLimitCents > 0 && <> of {formatPHP(finance.monthLimitCents)} budgeted</>}</p>
          {finance.attentionTotal > 0 && <><h3>Needs attention ({finance.attentionTotal})</h3>
            <ul>{finance.attention.map((item,i) => <li key={i}>{item.title}</li>)}</ul></>}
        </> : <p>Finance data is unavailable. Check your accounts in Finance.</p>}
        <Link href="/app/finance">Open finance</Link>
      </>;
      case "Memory": return <>
        {summary.agent?.length ? noteList(summary.agent.map(item => item.note)) :
          <p>{summary.agent ? "No recent memories." : "Automatic memory is off."}</p>}
        <Link href="/app/agent">Open agent activity</Link>
      </>;
      case "Graph": return <>
        <p>Your vault has {details.Notes} in {count(vault.folders, "folder")} with {details.Graph}.</p>
        <Link href="/app/graph">Open graph</Link>
      </>;
      default:
        if (turn.error) return "Couldn’t search your notes. Try again.";
        if (!turn.results) return "Searching notes…";
        if (!turn.results.length) return "No notes matched. Try a shorter phrase or select a source.";
        return <><h3>Matching notes</h3>{turn.results.map(note => <p key={note.id}>
          <NoteLink noteId={note.id}>{note.title}</NoteLink><br/>{note.snippet.replace(/<\/?mark>/g, "")}
        </p>)}</>;
    }
  };

  const composer = (
    <form className={styles.composer} onSubmit={e => { e.preventDefault(); void submit(); }}>
      {!open && <IconWaveSine size={22} />}
      <input ref={input} value={query} onChange={e => setQuery(e.target.value)} aria-label="Search vault or choose a source"
        placeholder="Search notes or type a source…" />
      <span title="Voice isn’t connected" role="img" aria-label="Voice unavailable"><IconMicrophoneOff size={18}/></span>
      <button disabled={pending || !query.trim()} aria-label="Send"><IconArrowUp size={19}/></button>
    </form>
  );

  return (
    <section aria-label="Today at a glance" className={styles.home} onKeyDown={e => {
      if (e.key === "Escape" && !(e.target as HTMLElement).closest("dialog,[data-slot='dialog-content']") && open && !drawer.open && !e.defaultPrevented) close();
    }}>
      <div className={styles.tools}>
        <span>{now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</span>
        <div>
          <button onClick={() => openNote(null)}>New task</button>
          <NoteLink noteId="new">New note</NoteLink>
          <button onClick={openCommandPalette}>Search notes</button>
          <button ref={trigger} onClick={() => setOpen(true)} aria-label="Conversation"><IconMessageCircle size={19}/></button>
        </div>
      </div>
      <div className={styles.scene}>
        <h1>{greeting(now.getHours())}</h1>
        <p>{summary.overdue.length ? count(summary.overdue.length,"overdue task")+" waiting on you" : "No overdue tasks"} · {details.Tasks}</p>
        <BrainMap active={open ? turns.at(-1)?.source : undefined} searching={pending} details={details} onSelect={choose}/>
        <div className={styles.bottom}>
          {open ? <button onClick={close}>Return to orb</button> : composer}
          <div className={styles.suggestions}>
            {(["Tasks","Notes","Finance"] as const).map(key =>
              <button key={key} onClick={() => choose(key)}>{questions[key]}</button>)}
          </div>
        </div>
      </div>
      {open && (
        <section className={styles.panel} role="dialog" aria-label="Conversation">
          <header>Conversation<button onClick={close} aria-label="Close conversation"><IconX size={18}/></button></header>
          <div className={styles.thread} role="log" aria-label="Messages" ref={thread} tabIndex={0}>
            {!turns.length && <p>Choose a source or search your notes. This conversation lasts until you leave Home.</p>}
            {turns.map((turn,i) => <article key={i}>
              <div className={styles.prompt}>{turn.question}</div>
              <strong className={styles.sender}>Chibako</strong>
              {answer(turn)}
            </article>)}
          </div>
          {composer}
        </section>
      )}
      {drawer.key > 0 && <TaskDrawer key={drawer.key} open={drawer.open} noteId={drawer.noteId} date={today}
        onOpenChange={value => setDrawer(d => ({ ...d, open: value }))}/>}
    </section>
  );
}
