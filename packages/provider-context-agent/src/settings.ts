/**
 * context-agent instance settings. Shared by the server driver and the client
 * settings form, so it holds only browser-safe schema code.
 *
 * @module provider-context-agent/settings
 */
import { CustomModelSetting } from "@t3tools/contracts/model";
import { makeBinaryPathSetting, makeProviderSettingsSchema } from "@t3tools/contracts/settings";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const ContextAgentSettings = makeProviderSettingsSchema(
  {
    enabled: Schema.Boolean.pipe(
      Schema.withDecodingDefault(Effect.succeed(false)),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    // No App URL: the app records its port in its storage folder, and Context Agent starts the app
    // there when none runs.
    // Empty: the engine release this build pins, which Context Agent downloads.
    command: makeBinaryPathSetting("").pipe(
      Schema.annotateKey({
        title: "Command",
        description:
          "Path to the context-agent executable. Leave it empty to use the engine release this version of Context Agent was made for, which it downloads. The executable serves both the app and the ACP bridge (`<command> acp`). Context Agent uses the app already running for the storage folder (`CONTEXT_AGENT_HOME`, else ~/.context-generactive-agent), or starts one and stops it when Context Agent stops.",
        providerSettingsForm: { placeholder: "Downloaded engine", clearWhenEmpty: "omit" },
      }),
    ),
    customModels: Schema.Array(CustomModelSetting).pipe(
      Schema.withDecodingDefault(Effect.succeed([])),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
  },
  {
    order: ["command"],
  },
);
export type ContextAgentSettings = typeof ContextAgentSettings.Type;
