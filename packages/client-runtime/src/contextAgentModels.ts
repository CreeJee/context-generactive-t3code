import type {
  ContextAgentAccountProvider,
  ContextAgentAccounts,
  ContextAgentModelChoices,
} from "@t3tools/contracts/contextAgentSettings";

/** A model and where it runs: a subscription, or the endpoint it is registered on. */
export interface ContextAgentModelSource {
  readonly provider: ContextAgentAccountProvider;
  readonly endpointId: string | null;
  readonly model: string;
}

export const modelChoiceKey = (source: ContextAgentModelSource) =>
  JSON.stringify([source.provider, source.endpointId, source.model]);

/** Whether the app has any model to run: an account that is signed in, or a registered model. */
export const hasConnectedModels = (accounts: ContextAgentAccounts) =>
  accounts.subscriptions.some((subscription) => subscription.accounts.length > 0) ||
  accounts.endpoints.some((endpoint) => endpoint.models.length > 0);

/**
 * Whether the app can run a model already chosen. The accounts alone answer it, except for a model
 * its subscription no longer lists, which shows once that list has been read: one that failed says
 * nothing about its models.
 */
export const isModelAvailable = (
  accounts: ContextAgentAccounts,
  modelChoices: ContextAgentModelChoices | null,
  source: ContextAgentModelSource,
) =>
  modelChoices !== null &&
  !modelChoices.reading &&
  !modelChoices.failures.some(
    ({ provider, endpointId }) => provider === source.provider && endpointId === source.endpointId,
  )
    ? modelChoices.choices.some((choice) => modelChoiceKey(choice) === modelChoiceKey(source))
    : source.provider === "openai-compatible"
      ? accounts.endpoints.some(
          (endpoint) =>
            endpoint.id === source.endpointId &&
            endpoint.models.some((model) => model.id === source.model),
        )
      : accounts.subscriptions.some(
          (subscription) =>
            subscription.provider === source.provider && subscription.accounts.length > 0,
        );
