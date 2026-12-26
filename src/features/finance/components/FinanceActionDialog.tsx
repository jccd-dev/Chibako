"use client";

import type { ReactNode } from "react";
import { cn } from "cn";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  modalFooterClassName,
  type DialogSize,
} from "@/components/ui/dialog";

/** Sticky footer for the buttons of a form inside FinanceActionDialog (Cancel first, primary last). Negative margins cancel DialogBody's px-5 py-4 so the tray pins flush to the modal bottom edge. */
export const financeDialogFooter = cn(modalFooterClassName, "sticky -bottom-4 -mx-5 -mb-4 mt-2");

/**
 * A secondary action over a detail drawer. Children mount only while open, so every opening starts from fresh form
 * state, and dismissal is blocked while `busy`.
 */
export function FinanceActionDialog({ open, onOpenChange, busy = false, size = "lg", title, description, eyebrow, children }: {
  open: boolean; onOpenChange: (open: boolean) => void; busy?: boolean; size?: DialogSize; title: string; description?: ReactNode; eyebrow?: string | null; children: ReactNode;
}) {
  return <Dialog open={open} onOpenChange={next => { if (next || !busy) onOpenChange(next); }}>
    <DialogContent size={size} showCloseButton={false}>
      <DialogHeader>
        {eyebrow && <p className="text-xs font-medium text-muted-foreground">{eyebrow}</p>}
        <DialogTitle>{title}</DialogTitle>
        {description && <DialogDescription>{description}</DialogDescription>}
      </DialogHeader>
      <DialogBody>{children}</DialogBody>
    </DialogContent>
  </Dialog>;
}
