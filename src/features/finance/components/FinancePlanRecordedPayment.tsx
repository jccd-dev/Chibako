"use client";

import { useEffect, useState } from "react";
import type { FinanceTransaction } from "@/features/finance/activity-types";
import type { FinanceActivityController } from "@/features/finance/use-finance-activity";
import { useFinanceRevision } from "@/features/finance/finance-changed";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FinanceCorrection } from "./FinanceCorrection";
import { FinanceActionDialog } from "./FinanceActionDialog";

export function FinancePlanRecordedPayment({ transactionId, activity }: { transactionId: string; activity: FinanceActivityController }) {
  const [open, setOpen] = useState(false);
  return <section aria-label="Recorded payment" className="flex flex-col gap-3">
    <p className="text-sm text-muted-foreground">Correcting this payment changes only this record. Delete preserves satisfaction; Revert reopens this plan. Use Edit plan to change the account for future payments.</p>
    <Button variant="outline" className="self-start" disabled={activity.busy} onClick={() => setOpen(true)}>Correct recorded payment</Button>
    <FinanceActionDialog open={open} onOpenChange={setOpen} busy={activity.busy} title="Correct recorded payment" description="Correcting this payment changes only this record.">
      <div className="[&>section]:border-t-0 [&>section]:pt-0">
        <RecordedCorrection transactionId={transactionId} activity={activity} onDone={() => setOpen(false)} />
      </div>
    </FinanceActionDialog>
  </section>;
}

// Mounted only while the dialog is open, so the record is read when needed and never shown stale.
function RecordedCorrection({ transactionId, activity, onDone }: { transactionId: string; activity: FinanceActivityController; onDone: () => void }) {
  const [reload, setReload] = useState(0);
  const revision = useFinanceRevision();
  const key = `${transactionId}:${reload}`;
  const [state, setState] = useState<{ key: string; record?: FinanceTransaction; error?: string } | null>(null);
  const { inspect } = activity;
  useEffect(() => {
    let current = true;
    inspect(transactionId).then(record => { if (current) setState({ key, record }); })
      .catch(e => { if (current) setState({ key, error: e instanceof Error ? e.message : "Could not load the recorded payment." }); });
    return () => { current = false; };
  }, [inspect, transactionId, key, revision]);
  const loaded = state?.key === key ? state : null;
  if (loaded?.error) return <Alert><AlertDescription>{loaded.error}<Button variant="outline" onClick={() => setReload(value => value + 1)}>Retry recorded payment</Button></AlertDescription></Alert>;
  if (!loaded?.record) return <p role="status" className="text-sm">Loading recorded payment…</p>;
  return <FinanceCorrection key={`${loaded.record.id}:${loaded.record.version}`} record={loaded.record} activity={activity} onSaved={onDone} />;
}
