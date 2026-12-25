import {
  type ContextAgentKnowledgeJobFailure,
  type ContextAgentProjectKnowledgeJobCommand,
  ContextAgentProjectKnowledgeJobsResult,
} from "@t3tools/contracts/contextAgentSettings";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import { contextAgentSettingsEnvironment } from "../../../state/contextAgentSettings";
import { useEnvironmentQuery } from "../../../state/query";
import { useAtomCommand } from "../../../state/use-atom-command";
import { commandFailureMessage } from "./contextAgentModelChoices";

/** One project of a context-agent app. */
export interface ContextAgentProjectTarget {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly projectId: string;
}

const isAvailableJobs = ContextAgentProjectKnowledgeJobsResult.guards.Available;

/** The project's memory jobs, and the commands that run them or settle what they proposed. */
export function useKnowledgeJobs(
  target: ContextAgentProjectTarget,
  options: { readonly onChanged: () => void; readonly onError: (message: string) => void },
) {
  const m = useMessages();
  const { environmentId, instanceId, projectId } = target;
  const [pending, setPending] = useState(false);
  const query = useEnvironmentQuery(
    contextAgentSettingsEnvironment.projectKnowledgeJobs({
      environmentId,
      input: { instanceId, projectId },
    }),
  );
  const runJob = useAtomCommand(contextAgentSettingsEnvironment.runProjectKnowledgeJob, {
    reportFailure: false,
  });
  const run = async (command: ContextAgentProjectKnowledgeJobCommand, failureTitle: string) => {
    setPending(true);
    const result = await runJob({ environmentId, input: { instanceId, projectId, command } });
    setPending(false);
    const failure = commandFailureMessage(result, failureTitle, m);
    if (failure !== null) options.onError(`${failureTitle}: ${failure}`);
    query.refresh();
    if (AsyncResult.isSuccess(result)) options.onChanged();
  };
  return {
    jobs: query.data !== null && isAvailableJobs(query.data) ? query.data.jobs : null,
    error: query.error,
    pending,
    run,
    refresh: query.refresh,
  };
}

export function useKnowledgeJobFailureText() {
  const gt = useGT();
  return (failure: ContextAgentKnowledgeJobFailure): string =>
    ({
      storage: gt`Could not read or write project memory storage.`,
      embedding: gt`Embedding or text indexing failed during the job.`,
      modelUnavailable: gt`No signed-in model is available. Check provider sign-in and try again.`,
      modelUnreachable: gt`The model stopped answering twice in a row. Check your connection and try again.`,
      internal: gt`The batch job stopped unexpectedly. Try again.`,
      other: gt`The batch job could not finish. Try again.`,
    })[failure];
}
