/**
 * Why a context-agent run failed, in the engine's own words. The bridge words each failure for
 * people and hides secrets in it before sending, so T3 shows it as it came.
 *
 * @module provider-context-agent/server/promptFailure
 */
import type {
  OrchestrationV2ProviderFailure,
  OrchestrationV2ProviderFailureClass,
} from "@t3tools/contracts/orchestrationV2";
import { makeProviderFailure } from "@t3tools/provider-core/server/failure";
import * as EffectAcpErrors from "effect-acp/errors";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const isAcpRequestError = Schema.is(EffectAcpErrors.AcpRequestError);

/** The bridge's data on a failed run: the engine's failure code, and what the provider said. */
const decodeRunFailure = Schema.decodeUnknownOption(
  Schema.Struct({ code: Schema.String, detail: Schema.optional(Schema.String) }),
);

interface FailureKind {
  readonly class: OrchestrationV2ProviderFailureClass;
  readonly retryable: boolean | null;
}

/** The engine's codes that say more than a provider error; T3 shows any other code as one. */
const failureKinds: ReadonlyMap<string, FailureKind> = new Map([
  ["provider_rate_limited", { class: "usage_limit", retryable: true }],
  ["provider_quota_exhausted", { class: "usage_limit", retryable: false }],
  ["provider_unreachable", { class: "transport_error", retryable: true }],
  ["provider_interrupted", { class: "transport_error", retryable: true }],
  ["provider_failed", { class: "provider_error", retryable: true }],
  ["provider_auth_failed", { class: "permission_error", retryable: false }],
  // The provider's safety policy stopped the answer; the same request tends to be stopped again.
  ["provider_refused", { class: "provider_error", retryable: false }],
]);
const otherFailure: FailureKind = { class: "provider_error", retryable: null };

/** ACP's error for a request that needs a sign-in first. */
const AUTH_REQUIRED = -32000;
const signInRequired: FailureKind = { class: "permission_error", retryable: false };

/** What the ACP SDK puts before the text of these errors. */
const SDK_MESSAGE_PREFIX = /^(?:Internal error|Authentication required): /u;

/** `undefined` for a failure the bridge did not answer, which the shared adapter words itself. */
export const contextAgentPromptFailure = (
  cause: unknown,
): OrchestrationV2ProviderFailure | undefined => {
  if (!isAcpRequestError(cause)) return undefined;
  const run = Option.getOrUndefined(decodeRunFailure(cause.data));
  const kind =
    cause.code === AUTH_REQUIRED
      ? signInRequired
      : ((run === undefined ? undefined : failureKinds.get(run.code)) ?? otherFailure);
  const wording = cause.errorMessage.replace(SDK_MESSAGE_PREFIX, "");
  return makeProviderFailure({
    message: run?.detail ? `${wording}\n${run.detail}` : wording,
    code: run?.code ?? String(cause.code),
    ...kind,
  });
};
