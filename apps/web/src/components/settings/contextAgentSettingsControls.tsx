import { commandFailureMessage } from "@t3tools/client-runtime/context-agent-settings-content";
import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import type { ContextAgentEngineSettingsCommand } from "@t3tools/contracts/contextAgentSettings";
import { type M, mSource } from "gt-react";

import { toastManager } from "../ui/toast";

/** Sends one settings command; a failure is told in a toast and answers false. */
export type RunCommand = (
  command: ContextAgentEngineSettingsCommand,
  failureTitle: string,
) => Promise<boolean>;

/** How every row of the context-agent settings pages changes the app's settings. */
export interface Controls {
  readonly run: RunCommand;
  /** A command is under way, so no other can be sent. */
  readonly disabled: boolean;
}

/** Tells a failed command in a toast titled `failureTitle`; one cut off by leaving is not told. */
export function toastCommandFailure(
  result: AtomCommandResult<unknown, unknown>,
  failureTitle: string,
  m: M = mSource,
) {
  const description = commandFailureMessage(result, m);
  if (description !== null) toastManager.add({ type: "error", title: failureTitle, description });
}
