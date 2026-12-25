import type { ContextAgentModelSource } from "@t3tools/client-runtime/context-agent-models";
import type {
  ContextAgentAccountProvider,
  ContextAgentDefaultModelChoice,
  ContextAgentEndpoint,
} from "@t3tools/contracts/contextAgentSettings";

export const SUBSCRIPTION_NAMES = { openai: "ChatGPT", anthropic: "Claude" } as const;

/** Where a model runs: the subscription's name, or the endpoint's label. */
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
