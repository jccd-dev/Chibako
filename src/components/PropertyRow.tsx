import styles from "./PropertyRow.module.css";
import type { ReactNode } from "react";
import type { PropertyType } from "@/lib/property-types";
import { PropertyIcon } from "./PropertyIcon";

export function PropertyRow({ label, type = "string", htmlFor, children, labelControl }: {
  label: string;
  type?: PropertyType;
  htmlFor?: string;
  children: ReactNode;
  labelControl?: ReactNode;
}) {
  const Label = htmlFor ? "label" : "span";
  return (
    <div data-long={label.length > 16 || undefined} className="group/property @container grid min-h-9 grid-cols-[clamp(5.5rem,32%,10rem)_minmax(0,1fr)] items-center text-sm">
      <div className="flex min-w-0 self-start pe-2 group-data-long/property:@max-[25rem]:col-span-full group-data-long/property:@max-[25rem]:pt-2 text-[13px] text-muted-foreground">
        {labelControl ?? (
          <Label htmlFor={htmlFor} title={label} className="flex min-h-9 min-w-0 items-center gap-2">
            <PropertyIcon label={label} type={type} />
            <span className="wrap-anywhere">{label}</span>
          </Label>
        )}
      </div>
      <div className={`${styles.value} group-data-long/property:@max-[25rem]:col-span-2`}>
        {children}
      </div>
    </div>
  );
}
