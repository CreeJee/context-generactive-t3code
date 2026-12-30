import type {
  ContextAgentAccountProvider,
  ContextAgentAccounts,
  ContextAgentDefaultModelChoice,
  ContextAgentDiscoveredModel,
  ContextAgentEndpoint,
  ContextAgentEndpointModel,
  ContextAgentEndpointModelInput,
  ContextAgentModelChoices,
  ContextAgentModelSelection,
} from "@t3tools/contracts/contextAgentSettings";
import * as Result from "effect/Result";
import { type M, mSource, msg, type Msg } from "gt-i18n";

/** A model and where it runs: a subscription, or the endpoint it is registered on. */
export interface ContextAgentModelSource {
  readonly provider: ContextAgentAccountProvider;
  readonly endpointId: string | null;
  readonly model: string;
}

export const modelChoiceKey = (source: ContextAgentModelSource) =>
  JSON.stringify([source.provider, source.endpointId, source.model]);

export const selectionSource = ({
  provider,
  account,
  model,
}: ContextAgentModelSelection): ContextAgentModelSource => ({
  provider,
  endpointId: provider === "openai-compatible" ? account : null,
  model,
});

export const SUBSCRIPTION_NAMES = { openai: "ChatGPT", anthropic: "Claude" } as const;

/** Where a model runs: the subscription's name, or the endpoint's label. */
export const modelSourceName = (
  { provider, endpointId }: Omit<ContextAgentModelSource, "model">,
  endpoints: ReadonlyArray<ContextAgentEndpoint>,
): string =>
  provider === "openai-compatible"
    ? (endpoints.find((endpoint) => endpoint.id === endpointId)?.label ?? endpointId ?? "")
    : SUBSCRIPTION_NAMES[provider];

/** Its listed name and where it runs; its id until a picker has read the lists. */
export const modelLabel = (
  source: ContextAgentModelSource,
  choice: ContextAgentDefaultModelChoice | undefined,
  endpoints: ReadonlyArray<ContextAgentEndpoint>,
): string => `${choice?.displayName ?? source.model} · ${modelSourceName(source, endpoints)}`;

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

/** What an endpoint's model can do, in one line. */
export const endpointModelDetails = (
  model: ContextAgentEndpointModel,
  resolve: M = mSource,
): string =>
  [
    resolve(msg`${{ tokens: model.contextWindow.toLocaleString() }} token context`),
    resolve(model.toolCalling ? msg("tools") : msg("no tools")),
    model.imageInput === true ? resolve(msg("images")) : null,
    (model.userReasoning ?? model.publishedReasoning)?.options.join("/") ?? null,
  ]
    .filter((detail) => detail !== null)
    .join(" · ");

export const IMAGE_INPUT_LABELS = {
  unset: msg("Images: as the endpoint lists"),
  yes: msg("Images: accepted"),
  no: msg("Images: not accepted"),
};

type ImageInput = keyof typeof IMAGE_INPUT_LABELS;

export const IMAGE_INPUTS: ReadonlyArray<ImageInput> = ["unset", "yes", "no"];

/** An endpoint model as its form holds it while the user types. */
export interface EndpointModelDraft {
  readonly id: string;
  readonly contextWindow: string;
  readonly outputBudget: string;
  readonly toolCalling: boolean;
  readonly imageInput: ImageInput;
  /** Separated by commas. */
  readonly efforts: string;
  readonly defaultEffort: string;
}

const imageInputChoice = (accepted: boolean | undefined): ImageInput =>
  accepted === undefined ? "unset" : accepted ? "yes" : "no";

export const endpointModelDraft = (
  model: ContextAgentEndpointModel | null,
): EndpointModelDraft => ({
  id: model?.id ?? "",
  contextWindow: String(model?.contextWindow ?? ""),
  outputBudget: String(model?.outputBudget ?? ""),
  toolCalling: model?.toolCalling ?? true,
  imageInput: imageInputChoice(model?.imageInput),
  efforts: model?.userReasoning?.options.join(", ") ?? "",
  defaultEffort: model?.userReasoning?.default ?? "",
});

/** The draft with a listed model's id and the limits its endpoint reported. */
export const withDiscoveredModel = (
  draft: EndpointModelDraft,
  { id, contextWindow, imageInput }: ContextAgentDiscoveredModel,
): EndpointModelDraft => ({
  ...draft,
  id,
  contextWindow: contextWindow === undefined ? draft.contextWindow : String(contextWindow),
  imageInput: imageInput === undefined ? draft.imageInput : imageInputChoice(imageInput),
});

export const effortsPlaceholder = (model: ContextAgentEndpointModel | null): string | Msg =>
  model?.publishedReasoning === undefined
    ? msg("Reasoning efforts, such as low, medium, high")
    : msg`Empty uses the endpoint's: ${{ efforts: model.publishedReasoning.options.join(", ") }}`;

const positiveInteger = (text: string): number | null => {
  const value = Number(text.trim());
  return Number.isSafeInteger(value) && value > 0 ? value : null;
};

/** The model the draft describes, or what to fix first. */
export const endpointModelInput = (
  draft: EndpointModelDraft,
  existing: ContextAgentEndpointModel | null,
): Result.Result<ContextAgentEndpointModelInput, string | Msg> => {
  const id = draft.id.trim();
  if (id === "") return Result.fail(msg("Enter the model's id."));
  const contextWindow = positiveInteger(draft.contextWindow);
  if (contextWindow === null)
    return Result.fail(msg("Enter the context window as a whole number of tokens."));
  const outputBudget = positiveInteger(draft.outputBudget);
  if (draft.outputBudget.trim() !== "" && outputBudget === null)
    return Result.fail(msg("Enter the output budget as a whole number of tokens."));
  const options = draft.efforts
    .split(",")
    .map((effort) => effort.trim())
    .filter((effort) => effort !== "");
  // The form locks the default while no efforts are written, so one left there is not a mistake.
  const defaultEffort = options.length === 0 ? "" : draft.defaultEffort.trim();
  if (defaultEffort !== "" && !options.includes(defaultEffort))
    return Result.fail(msg("The default effort must be one of the efforts."));
  return Result.succeed({
    id,
    contextWindow,
    outputBudget,
    toolCalling: draft.toolCalling,
    ...(draft.imageInput === "unset" ? {} : { imageInput: draft.imageInput === "yes" }),
    // No efforts written: the endpoint's published ones apply.
    ...(options.length > 0
      ? {
          userReasoning: { options, ...(defaultEffort === "" ? {} : { default: defaultEffort }) },
        }
      : existing?.userReasoning === undefined
        ? {}
        : { userReasoning: null }),
  });
};
