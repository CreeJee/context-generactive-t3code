import type { BoardAnswer } from "@t3tools/client-runtime/context-agent-board-content";
import {
  boardCommandResult,
  BoardCommandResult,
  boardCommandResultText,
} from "@t3tools/client-runtime/context-agent-board-presentation";
import type { ContextAgentCommand } from "@t3tools/contracts/contextAgentBoard";
import { useMessages } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { cn } from "../../../lib/cn";
import { contextAgentBoardEnvironment } from "../../../state/contextAgentBoard";
import { useAtomCommand } from "../../../state/use-atom-command";
import type { GoalBoardTarget } from "./goalBoardTarget";

/** The thread whose board is shown, and whether this client may act on it. */
export interface GoalBoardAccess extends GoalBoardTarget {
  readonly canOperate: boolean;
}

/** Runs one command on the board, with whether it runs now and what became of the last one. */
export function useBoardCommand(thread: GoalBoardTarget) {
  const m = useMessages();
  const send = useAtomCommand(contextAgentBoardEnvironment.command, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<BoardCommandResult | null>(null);
  const run = async (command: ContextAgentCommand): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    setResult(null);
    const next = boardCommandResult(
      await send({
        environmentId: thread.environmentId,
        input: { threadId: thread.threadId, command },
      }),
    );
    setBusy(false);
    setResult(next);
    return BoardCommandResult.$is("Done")(next);
  };
  const text = result === null ? null : boardCommandResultText(result, m);
  const status =
    text === null ? null : (
      <Text
        accessibilityLiveRegion="polite"
        className={cn(
          "text-xs",
          BoardCommandResult.$is("Failed")(result)
            ? "text-danger-foreground"
            : "text-foreground-muted",
        )}
      >
        {text}
      </Text>
    );
  return { run, busy, result, status };
}

/** A row of answer buttons, with a spinner while one of them runs. */
export function AnswerRow(props: { readonly busy: boolean; readonly children: ReactNode }) {
  return (
    <View className="flex-row flex-wrap items-center gap-2">
      {props.children}
      {props.busy ? <AppActivityIndicator size="small" /> : null}
    </View>
  );
}

/** The answers a person can give, and what became of the last one; nothing for a reader. */
export function BoardAnswers(
  props: GoalBoardAccess & { readonly answers: ReadonlyArray<BoardAnswer> },
) {
  const m = useMessages();
  const command = useBoardCommand(props);
  if (!props.canOperate) return null;
  return (
    <>
      <AnswerRow busy={command.busy}>
        {props.answers.map((answer) => {
          const label = m(answer.label);
          return (
            <Button
              key={label}
              size="compact"
              tone={answer.primary ? "primary" : "secondary"}
              label={label}
              disabled={command.busy}
              onPress={() => void command.run(answer.command)}
            />
          );
        })}
      </AnswerRow>
      {command.status}
    </>
  );
}
