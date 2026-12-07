import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function railItemClass(active = false, className?: string) {
  return cn(
    buttonVariants({ variant: "ghost", size: "icon-sm" }),
    "relative text-muted-foreground [&_svg:not([class*='size-'])]:size-4",
    active && "bg-accent text-foreground",
    className,
  );
}
