import { modelSourceName } from "@t3tools/client-runtime/context-agent-models";
import type {
  ContextAgentEndpoint,
  ContextAgentModelListFailure,
} from "@t3tools/contracts/contextAgentSettings";
import { useGT } from "gt-react";

import { Button } from "../ui/button";

/** Whose models a picker lacks, and why. The other accounts' models are still offered. */
export function ContextAgentModelListFailures(props: {
  readonly failures: ReadonlyArray<ContextAgentModelListFailure>;
  readonly endpoints: ReadonlyArray<ContextAgentEndpoint>;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  if (props.failures.length === 0) return null;
  return (
    <div role="alert" className="flex flex-col items-start gap-1.5 text-xs text-destructive">
      {props.failures.map((failure) => (
        <p key={`${failure.provider}:${failure.endpointId ?? ""}`}>
          {gt`Could not read the models of ${{ source: modelSourceName(failure, props.endpoints) }}.`}{" "}
          {failure.message}
        </p>
      ))}
      <Button size="xs" variant="outline" onClick={props.onRetry}>
        {gt`Try again`}
      </Button>
    </div>
  );
}
