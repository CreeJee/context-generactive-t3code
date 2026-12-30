import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { cn } from "~/lib/utils";

/** A labelled row on the Goal board that folds and unfolds what follows it. */
export function GoalBoardFold(props: {
  readonly label: ReactNode;
  /** Names the label for a section's `aria-labelledby`. */
  readonly labelId?: string;
  /** How many entries it holds; null shows no number. */
  readonly count: number | null;
  readonly startsOpen: boolean;
  readonly rowClassName?: string;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(props.startsOpen);
  const Chevron = open ? ChevronDownIcon : ChevronRightIcon;
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={cn(
          "flex h-7 w-full items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          props.rowClassName,
        )}
      >
        <Chevron aria-hidden className="size-3.5 shrink-0" />
        <span id={props.labelId} className="min-w-0 truncate">
          {props.label}
        </span>
        {props.count === null ? null : <span className="tabular-nums">{props.count}</span>}
      </button>
      {open ? props.children : null}
    </>
  );
}
