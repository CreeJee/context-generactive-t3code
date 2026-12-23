import type { ContextAgentModelSource } from "@t3tools/client-runtime/context-agent-models";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  ContextAgentAccountProvider,
  ContextAgentDefaultModelChoice,
  ContextAgentEndpoint,
  ContextAgentModelSelection,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { type M, mSource, msg } from "gt-react-native";

export const SUBSCRIPTION_NAMES = { openai: "ChatGPT", anthropic: "Claude" } as const;

/** The menu row shown while some models are still being read. */
export const READING_MODELS = "reading";

export const selectionSource = (
  selection: ContextAgentModelSelection,
): ContextAgentModelSource => ({
  provider: selection.provider,
  endpointId: selection.provider === "openai-compatible" ? selection.account : null,
  model: selection.model,
});

export const modelSourceName = (
  source: { readonly provider: ContextAgentAccountProvider; readonly endpointId: string | null },
  endpoints: ReadonlyArray<ContextAgentEndpoint>,
) =>
  source.provider === "openai-compatible"
    ? (endpoints.find((endpoint) => endpoint.id === source.endpointId)?.label ??
      source.endpointId ??
      "")
    : SUBSCRIPTION_NAMES[source.provider];

/** Its listed name and where it runs; its id until a picker has read the lists. */
export const modelLabel = (
  source: ContextAgentModelSource,
  choice: ContextAgentDefaultModelChoice | undefined,
  endpoints: ReadonlyArray<ContextAgentEndpoint>,
) => `${choice?.displayName ?? source.model} · ${modelSourceName(source, endpoints)}`;

export const wholeNumber = (text: string): number | null =>
  /^\d+$/.test(text.trim()) ? Number(text.trim()) : null;

export const positiveInteger = (text: string): number | null => {
  const value = Number(text.trim());
  return Number.isSafeInteger(value) && value > 0 ? value : null;
};

/** Returns a user-facing failure message, or null on success or interruption. */
export function commandFailureMessage(
  result: AtomCommandResult<unknown, unknown>,
  fallback: string,
  m: M = mSource,
): string | null {
  if (AsyncResult.isSuccess(result) || isAtomCommandInterrupted(result)) return null;
  const error = squashAtomCommandFailure(result);
  if (error instanceof Error) {
    return (
      thrownErrorMessage(error, m) ?? (error.message.trim().length > 0 ? error.message : fallback)
    );
  }
  return m(msg("The context-agent app did not carry out the change."));
}
