"use client";

import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

/** Multi-select chips for one select property; no chip pressed means any value. */
export function ChoiceFilter({ label, options, value, onChange, getOptionClassName, getOptionDotClassName }: {
  label: string;
  options: string[];
  value: string[];
  onChange: (next: string[]) => void;
  getOptionClassName?: (option: string, selected: boolean) => string;
  getOptionDotClassName?: (option: string) => string;
}) {
  // Off-list values from a URL stay visible so they can be cleared.
  const choices = [...options, ...value.filter((choice) => !options.includes(choice))];
  return (
    <div className="flex items-center gap-2">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <ToggleGroup
        multiple
        variant="default"
        size="sm"
        spacing={1}
        aria-label={`Filter by ${label.toLowerCase()}`}
        value={value}
        onValueChange={(next) => onChange(choices.filter((choice) => next.includes(choice)))}
        className="flex-wrap"
      >
        {choices.map((choice) => {
          const selected = value.includes(choice);
          const dotClass = getOptionDotClassName?.(choice);
          return (
            <ToggleGroupItem
              key={choice}
              value={choice}
              className={cn(
                "h-7 gap-1.5 rounded-full border-0 px-2.5 text-xs font-medium transition-colors",
                "bg-[var(--task-tray)] text-muted-foreground hover:text-foreground",
                getOptionClassName?.(choice, selected),
              )}
            >
              {dotClass && <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", dotClass)} />}
              <span>{choice}</span>
            </ToggleGroupItem>
          );
        })}
      </ToggleGroup>
    </div>
  );
}
