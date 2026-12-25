import type { ContextAgentAccounts } from "@t3tools/contracts/contextAgentSettings";
import { assert, it } from "vite-plus/test";

import { isModelAvailable } from "./contextAgentModels.ts";

const accounts: ContextAgentAccounts = {
  subscriptions: [
    { provider: "anthropic", accounts: [{ id: "c1", label: "Claude 1", selected: true }] },
  ],
  endpoints: [],
  defaultModel: null,
};
const model = { provider: "anthropic", endpointId: null, model: "claude-opus-5-5" } as const;

it("calls a model unavailable only when its own list was read without it", () => {
  const read = { choices: [], reading: false, failures: [] };
  const failed = {
    provider: "anthropic",
    endpointId: null,
    message: "It did not answer.",
  } as const;
  assert.isFalse(isModelAvailable(accounts, read, model));
  assert.isTrue(isModelAvailable(accounts, { ...read, failures: [failed] }, model));
  assert.isFalse(
    isModelAvailable(
      accounts,
      { ...read, failures: [{ ...failed, provider: "openai-compatible", endpointId: "e1" }] },
      model,
    ),
  );
});
