import { type ReactNode, useState } from "react";
import { Pressable } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";

/** The heading of a section on the Goal board sheet. */
export function GoalBoardHeading(props: { readonly children: ReactNode }) {
  return (
    <Text
      accessibilityRole="header"
      className="font-t3-bold text-2xs uppercase tracking-[1.1px] text-foreground-secondary"
    >
      {props.children}
    </Text>
  );
}

/** A labelled row on the Goal board that folds and unfolds what follows it. */
export function GoalBoardFold(props: {
  readonly label: string;
  /** How many entries it holds. */
  readonly count: number;
  readonly startsOpen: boolean;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(props.startsOpen);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        className="min-h-9 flex-row items-center gap-1.5 active:opacity-70"
      >
        <SymbolView
          name={open ? "chevron.down" : "chevron.right"}
          size={11}
          tintColorClassName="accent-foreground-muted"
        />
        <Text className="min-w-0 shrink font-t3-medium text-xs text-foreground-secondary">
          {props.label}
        </Text>
        <Text className="text-xs tabular-nums text-foreground-muted">{props.count}</Text>
      </Pressable>
      {open ? props.children : null}
    </>
  );
}
