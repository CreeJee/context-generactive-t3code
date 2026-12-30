import type { BoardAnswer } from "@t3tools/client-runtime/context-agent-board-content";
import {
  boardCommandResult,
  BoardCommandResult,
  boardCommandResultText,
} from "@t3tools/client-runtime/context-agent-board-presentation";
import type { ContextAgentCommand } from "@t3tools/contracts/contextAgentBoard";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useMessages } from "gt-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { contextAgentBoardEnvironment } from "../../state/contextAgentBoard";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { Button, InlineButton } from "../ui/button";
import { Spinner } from "../ui/spinner";

/** The thread whose board is shown, and whether this client may act on it. */
export interface GoalBoardAccess {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly canOperate: boolean;
}

/** Runs one command on the board, with whether it runs now and what became of the last one. */
export function useBoardCommand(thread: Pick<GoalBoardAccess, "environmentId" | "threadId">) {
  const m = useMessages();
  const send = useOrchestrationCommand(contextAgentBoardEnvironment.command, {
    reportFailure: false,
  });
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
      <p
        role="status"
        className={cn(
          "text-xs",
          BoardCommandResult.$is("Failed")(result) ? "text-destructive" : "text-muted-foreground",
        )}
      >
        {text}
      </p>
    );
  return { run, busy, result, status };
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
      <div className="flex flex-wrap items-center gap-1.5">
        {props.answers.map((answer) => {
          const label = m(answer.label);
          return (
            <Button
              key={label}
              size="xs"
              variant={answer.primary ? "default" : "outline"}
              disabled={command.busy}
              onClick={() => void command.run(answer.command)}
            >
              {label}
            </Button>
          );
        })}
        {command.busy ? <Spinner size="xs" /> : null}
      </div>
      {command.status}
    </>
  );
}

/** An answer that stands at the end of a board notice's sentence. */
export function InlineBoardAnswer(props: GoalBoardAccess & { readonly answer: BoardAnswer }) {
  const m = useMessages();
  const command = useBoardCommand(props);
  if (!props.canOperate) return null;
  return (
    <span className="ms-1 inline-flex flex-col">
      <InlineButton disabled={command.busy} onClick={() => void command.run(props.answer.command)}>
        {m(props.answer.label)}
      </InlineButton>
      {command.status}
    </span>
  );
}
