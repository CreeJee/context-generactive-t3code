import type { ContextAgentAccounts } from "@t3tools/contracts/contextAgentSettings";
import * as Result from "effect/Result";
import { assert, it } from "vite-plus/test";

import {
  endpointModelDraft,
  endpointModelInput,
  canKeepModelSelection,
} from "./contextAgentModels.ts";

const accounts: ContextAgentAccounts = {
  subscriptions: [
    { provider: "anthropic", accounts: [{ id: "c1", label: "Claude 1", selected: true }] },
  ],
  endpoints: [],
  defaultModel: null,
};
const model = { provider: "anthropic", endpointId: null, model: "claude-opus-5-5" } as const;

it("gives a model back the endpoint's efforts when the written ones are emptied", () => {
  const written = {
    id: "qwen",
    contextWindow: 32_000,
    outputBudget: null,
    toolCalling: true,
    userReasoning: { options: ["low", "high"], default: "high" },
  };
  const emptied = { ...endpointModelDraft(written), efforts: "" };
  assert.deepEqual(
    endpointModelInput(emptied, written),
    Result.succeed({ ...written, userReasoning: null }),
  );
});

it("calls a model unavailable only when its own list was read without it", () => {
  const read = { choices: [], reading: false, failures: [] };
  const failed = {
    provider: "anthropic",
    endpointId: null,
    message: "It did not answer.",
  } as const;
  assert.isFalse(canKeepModelSelection(accounts, read, model));
  assert.isTrue(canKeepModelSelection(accounts, { ...read, failures: [failed] }, model));
  assert.isFalse(
    canKeepModelSelection(
      accounts,
      { ...read, failures: [{ ...failed, provider: "openai-compatible", endpointId: "e1" }] },
      model,
    ),
  );
});
