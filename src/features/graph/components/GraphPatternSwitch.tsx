"use client";

import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { LayoutChoice } from "@/features/graph/use-graph-pattern";

const OPTIONS: Array<{ value: LayoutChoice; label: string }> = [
  { value: "globe", label: "Globe" },
  { value: "radial", label: "Radial" },
];

export function GraphPatternSwitch({ value, onChange }: { value: LayoutChoice; onChange: (next: LayoutChoice) => void }) {
  return (
    <ToggleGroup
      aria-label="Graph layout"
      variant="outline"
      spacing={0}
      className="rounded-md bg-popover"
      value={[value]}
      onValueChange={(values) => { if (values[0]) onChange(values[0] as LayoutChoice); }}
    >
      {OPTIONS.map((option) => (
        <ToggleGroupItem key={option.value} value={option.value} className="flex-1">
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
