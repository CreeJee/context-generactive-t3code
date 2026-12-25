import { assert, describe, it } from "@effect/vitest";
import * as EffectAcpErrors from "effect-acp/errors";

import { contextAgentPromptFailure } from "./promptFailure.ts";

const failureOf = (code: string, message: string, detail: string) =>
  contextAgentPromptFailure(
    new EffectAcpErrors.AcpRequestError({
      code: -32603,
      errorMessage: `Internal error: ${message}`,
      data: { code, detail },
    }),
  );

describe("contextAgentPromptFailure", () => {
  it("says why the engine's run failed", () => {
    assert.deepEqual(
      failureOf(
        "provider_rate_limited",
        "공급자가 요청을 잠시 제한하고 있습니다.",
        "Anthropic API error 429: rate_limit_error",
      ),
      {
        class: "usage_limit",
        message:
          "공급자가 요청을 잠시 제한하고 있습니다.\nAnthropic API error 429: rate_limit_error",
        code: "provider_rate_limited",
        retryable: true,
      },
    );
    assert.deepEqual(
      failureOf(
        "provider_interrupted",
        "답변을 받는 중에 공급자와의 연결이 끊겼습니다.",
        "Compatible API connection closed before the answer finished: ETIMEDOUT",
      ),
      {
        class: "transport_error",
        message:
          "답변을 받는 중에 공급자와의 연결이 끊겼습니다.\nCompatible API connection closed before the answer finished: ETIMEDOUT",
        code: "provider_interrupted",
        retryable: true,
      },
    );
    assert.equal(
      failureOf("provider_auth_failed", "다시 로그인해 주십시오.", "HTTP 403")?.class,
      "permission_error",
    );
    // Sending the same request again would only be refused again.
    const refused = failureOf(
      "provider_refused",
      "공급자의 안전 정책이 답변을 막았습니다.",
      "Anthropic stopped the answer: refusal",
    );
    assert.equal(refused?.class, "provider_error");
    assert.isFalse(refused?.retryable);
  });

  it("shows a refusal without a run, and a code this T3 does not know", () => {
    assert.deepEqual(
      contextAgentPromptFailure(
        new EffectAcpErrors.AcpRequestError({
          code: -32603,
          errorMessage: "Internal error: 등록된 프로젝트가 아닙니다.",
        }),
      ),
      {
        class: "provider_error",
        message: "등록된 프로젝트가 아닙니다.",
        code: "-32603",
        retryable: null,
      },
    );
    assert.equal(failureOf("added_later", "새 실패", "detail")?.code, "added_later");
  });

  it("leaves a failure the bridge did not answer to the shared adapter", () => {
    assert.isUndefined(contextAgentPromptFailure(new Error("pipe closed")));
  });
});
