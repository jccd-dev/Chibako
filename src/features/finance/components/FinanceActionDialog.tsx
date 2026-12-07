"use client";

import type { ReactNode } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** Sticky footer for the buttons of a form inside FinanceActionDialog (Cancel first, primary last). `-bottom-4` cancels the body padding so it pins to the real bottom edge. */
export const financeDialogFooter = "sticky -bottom-4 -mx-4 -mb-4 mt-2 flex flex-col-reverse gap-2 border-t border-border bg-popover p-4 sm:flex-row sm:justify-end";

/**
 * A secondary action over a detail drawer. Children mount only while open, so every opening starts from fresh form
 * state, and dismissal is blocked while `busy`.
 */
export function FinanceActionDialog({ open, onOpenChange, busy = false, title, description, eyebrow, children }: {
  open: boolean; onOpenChange: (open: boolean) => void; busy?: boolean; title: string; description?: ReactNode; eyebrow?: string | null; children: ReactNode;
}) {
  return <Dialog open={open} onOpenChange={next => { if (next || !busy) onOpenChange(next); }}>
    <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg motion-reduce:animate-none" showCloseButton={false}>
      <DialogHeader className="shrink-0 border-b border-border p-4">
        {eyebrow && <p className="text-xs font-medium text-muted-foreground">{eyebrow}</p>}
        <DialogTitle>{title}</DialogTitle>
        {description && <DialogDescription>{description}</DialogDescription>}
      </DialogHeader>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">{children}</div>
    </DialogContent>
  </Dialog>;
}
