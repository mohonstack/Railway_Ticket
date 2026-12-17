import { ChevronDown } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * Native `<select>` dressed in shadcn's input styling (no Radix needed —
 * the platform control keeps its keyboard/mobile behaviour). `className`
 * lands on the `<select>` itself, so `w-auto` in a filter row works.
 */
const BASE =
  "border-input text-foreground h-9 w-full appearance-none rounded-md border bg-transparent px-3 pr-8 text-sm shadow-xs transition-[color,box-shadow] outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50";

export default function Select({ className, children, ...props }) {
  return (
    <div className="relative">
      <select className={cn(BASE, className)} {...props}>
        {children}
      </select>
      <ChevronDown
        size={16}
        className="text-muted-foreground pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2"
        aria-hidden="true"
      />
    </div>
  );
}
