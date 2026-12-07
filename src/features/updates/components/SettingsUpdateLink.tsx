"use client";

import { useId } from "react";
import Link from "next/link";
import { IconGear } from "@/components/icons";
import { Tip } from "@/components/IconTip";
import { railItemClass } from "@/components/layout/rail-item";
import { useUpdates } from "../use-updates";

export function SettingsUpdateLink({ active }: { active: boolean }) {
  const { view } = useUpdates();
  const descriptionId = useId();
  const available = view?.state === "available" && view.operation?.phase !== "needs_attention";
  const description = available ? `Update available: v${view.latest?.version}` : undefined;

  return (
    <Tip label={description ? `Settings — ${description}` : "Settings"} side="right">
      <Link
        href="/app/settings"
        aria-label="Settings"
        aria-describedby={available ? descriptionId : undefined}
        className={railItemClass(active)}
      >
        <IconGear size={16} />
        {available && <>
          <span aria-hidden="true" className="absolute right-0.5 top-0.5 size-1.5 rounded-full bg-primary" />
          <span id={descriptionId} className="sr-only">{description}</span>
        </>}
      </Link>
    </Tip>
  );
}
