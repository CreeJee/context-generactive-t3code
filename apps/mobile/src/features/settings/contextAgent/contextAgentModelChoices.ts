import { modelSourceName } from "@t3tools/client-runtime/context-agent-models";
import type {
  ContextAgentEndpoint,
  ContextAgentModelListFailure,
} from "@t3tools/contracts/contextAgentSettings";
import type { MenuAction } from "@react-native-menu/menu";
import type { useGT } from "gt-react-native";

/** The menu row shown while some models are still being read. */
const READING_MODELS = "reading";
/** The menu row that reads the lists that failed again. */
export const READ_MODELS_AGAIN = "read-again";

/** The model menu's last rows: that lists are still being read, or whose could not be, and why. */
export const modelListStateActions = (
  state: {
    readonly reading: boolean;
    readonly failures: ReadonlyArray<ContextAgentModelListFailure>;
  },
  endpoints: ReadonlyArray<ContextAgentEndpoint>,
  gt: ReturnType<typeof useGT>,
): ReadonlyArray<MenuAction> => [
  ...(state.reading
    ? [{ id: READING_MODELS, title: gt`Reading models…`, attributes: { disabled: true } }]
    : []),
  ...state.failures.map((failure) => ({
    id: `failed:${failure.provider}:${failure.endpointId ?? ""}`,
    title: gt`Could not read the models of ${{ source: modelSourceName(failure, endpoints) }}.`,
    subtitle: failure.message,
    attributes: { disabled: true },
  })),
  ...(state.failures.length > 0 ? [{ id: READ_MODELS_AGAIN, title: gt`Try again` }] : []),
];
