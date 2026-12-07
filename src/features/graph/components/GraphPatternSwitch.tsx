"use client";

import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { GraphPattern } from "@/features/graph/galaxy-style";

const OPTIONS: Array<{ value: GraphPattern; label: string }> = [
  { value: "galaxy", label: "Galaxy" },
  { value: "radial", label: "Radial" },
];

export function GraphPatternSwitch({ value, onChange }: { value: GraphPattern; onChange: (next: GraphPattern) => void }) {
  return (
    <ToggleGroup
      aria-label="Graph layout"
      variant="outline"
      spacing={0}
      className="rounded-md bg-popover"
      value={[value]}
      onValueChange={(values) => { if (values[0]) onChange(values[0] as GraphPattern); }}
    >
      {OPTIONS.map((option) => (
        <ToggleGroupItem key={option.value} value={option.value} className="flex-1">
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
