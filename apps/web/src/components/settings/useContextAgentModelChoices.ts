import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { useState } from "react";

import { contextAgentSettingsEnvironment } from "../../state/contextAgentSettings";
import { useEnvironmentQuery } from "../../state/query";

/** The models one picker offers, read from the first time it opens. */
export function useContextAgentModelChoices(target: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
}) {
  const [opened, setOpened] = useState(false);
  const query = useEnvironmentQuery(
    opened
      ? contextAgentSettingsEnvironment.modelChoices({
          environmentId: target.environmentId,
          input: { instanceId: target.instanceId },
        })
      : null,
  );
  return {
    /** Null until a picker opened and the first answer came. */
    modelChoices: query.data,
    /** The accounts and endpoints whose models could not be read. */
    failures: query.data?.failures ?? [],
    retry: query.refresh,
    reading: opened && query.error === null && (query.data?.reading ?? true),
    onOpenChange: (open: boolean) => {
      if (open) setOpened(true);
    },
  };
}
