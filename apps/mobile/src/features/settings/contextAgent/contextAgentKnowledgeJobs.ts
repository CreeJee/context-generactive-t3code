import { commandFailureMessage } from "@t3tools/client-runtime/context-agent-settings-content";
import {
  type ContextAgentProjectKnowledgeJobCommand,
  ContextAgentProjectKnowledgeJobsResult,
} from "@t3tools/contracts/contextAgentSettings";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react-native";
import { useState } from "react";

import { contextAgentSettingsEnvironment } from "../../../state/contextAgentSettings";
import { useEnvironmentQuery } from "../../../state/query";
import { useAtomCommand } from "../../../state/use-atom-command";

/** One project of a context-agent engine. */
export interface ContextAgentProjectTarget {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly projectId: string;
}

const isAvailableJobs = ContextAgentProjectKnowledgeJobsResult.guards.Available;

/** The project's memory jobs, and the commands that run them or review what they proposed. */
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
    const failure = commandFailureMessage(result, m);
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
