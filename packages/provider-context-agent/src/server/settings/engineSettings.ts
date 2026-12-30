/**
 * The context-agent engine's own settings over its HTTP API (`/api/settings/*`): read into T3's
 * contract a part at a time, and changed by T3's settings commands. Nothing is kept here; every
 * answer is the app's.
 *
 * @module provider-context-agent/server/settings/engineSettings
 */
import {
  type ContextAgentEngineSettings,
  ContextAgentEngineSettingsCommand,
  type ContextAgentEngineSettingsError,
  ContextAgentClaudeImageConsent,
  ContextAgentEmbeddingMode,
  ContextAgentGoalModelRole,
  type ContextAgentGoalSettings,
  ContextAgentModelSelection,
  ContextAgentOrderedProject,
} from "@t3tools/contracts/contextAgentSettings";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as HttpClient from "effect/http/HttpClient";

import { AbsentAsNull } from "../engineSchema.ts";
import { JsonTaggedUnion } from "../engineUnion.ts";
import type { PartReaders } from "../liveState.ts";
import { getEngineSetting, postEngineSetting, settingsError } from "./engineSettingsHttp.ts";
import {
  EngineModelPurpose,
  readConversationSettings,
  readEmbeddingSettings,
  readImportSettings,
  readInterpretationSettings,
  readModelDownloads,
  readRecallSettings,
} from "./engineMemorySettings.ts";
import {
  IMAGE_SETTINGS_PATH,
  KAGI_SETTINGS_PATH,
  keyGoesToThisMachine,
  readImageSettings,
  readKagiSettings,
} from "./engineToolSettings.ts";

/** The parts of the app's settings, each read on its own when the app announces its change. */
export type ContextAgentEngineSettingsPart = keyof ContextAgentEngineSettings;

/** The app's `goalTaskConcurrencyLimit`: the most Goal tasks it runs at once. */
const CONCURRENCY_LIMIT = 32;

/** A model choice the app stores, null when the user made none. */
export const EngineModelSelection = Schema.NullOr(
  Schema.Struct({
    ...ContextAgentModelSelection.fields,
    account: AbsentAsNull(Schema.String),
  }),
);

const EngineBoardSettings = Schema.Struct({
  configured: Schema.NullOr(Schema.Int),
  effective: Schema.Int,
  projectOrder: Schema.Array(Schema.String),
  roleModels: Schema.Struct({
    planner: EngineModelSelection,
    goalTaskAgent: EngineModelSelection,
    verifier: EngineModelSelection,
  }),
});

const EngineModelSetting = Schema.Struct({ model: EngineModelSelection });

/** A selection as the app takes it: without the account when it names none. */
const SentModelSelection = Schema.Struct({
  ...ContextAgentModelSelection.fields,
  account: Schema.optionalKey(Schema.String),
});

const selectionToSend = (
  selection: ContextAgentModelSelection | null,
): Effect.Effect<typeof SentModelSelection.Type | null, ContextAgentEngineSettingsError> => {
  if (selection === null) return Effect.succeed(null);
  const { account, ...rest } = selection;
  if (account !== null) return Effect.succeed({ ...rest, account });
  // The app runs an endpoint's model only on the endpoint it names.
  return selection.provider === "openai-compatible"
    ? Effect.fail(settingsError("refused", "Choose the endpoint the model is registered on."))
    : Effect.succeed(rest);
};

/** How the app runs Goals: Goal task concurrency, project order, and its role and helper models. */
export const readContextAgentGoalSettings = Effect.fn("contextAgent.readGoalSettings")(function* (
  httpClient: HttpClient.HttpClient,
  engineUrl: string,
) {
  const { boardSettings, skillSelection, improvement, shownProjects } = yield* Effect.all(
    {
      boardSettings: getEngineSetting(
        httpClient,
        engineUrl,
        EngineBoardSettings,
        "/api/settings/goal-board",
      ),
      skillSelection: getEngineSetting(
        httpClient,
        engineUrl,
        EngineModelSetting,
        "/api/settings/skill-selection",
      ),
      improvement: getEngineSetting(
        httpClient,
        engineUrl,
        EngineModelSetting,
        "/api/settings/improvement-model",
      ),
      shownProjects: getEngineSetting(
        httpClient,
        engineUrl,
        Schema.Array(ContextAgentOrderedProject),
        "/api/projects",
      ),
    },
    { concurrency: "unbounded" },
  );
  return {
    concurrency: boardSettings.configured,
    effectiveConcurrency: boardSettings.effective,
    concurrencyLimit: CONCURRENCY_LIMIT,
    // The order also keeps archived and removed projects, which are not shown.
    projectOrder: Arr.getSomes(
      boardSettings.projectOrder.map((id) =>
        Arr.findFirst(shownProjects, (project) => project.id === id),
      ),
    ),
    roleModels: boardSettings.roleModels,
    skillSelectionModel: skillSelection.model,
    improvementModel: improvement.model,
  } satisfies ContextAgentGoalSettings;
});

/** How each part of the settings is read from the app. */
export const contextAgentEngineSettingsReaders = (
  httpClient: HttpClient.HttpClient,
  engineUrl: string,
): PartReaders<ContextAgentEngineSettings, ContextAgentEngineSettingsError> => ({
  goals: readContextAgentGoalSettings(httpClient, engineUrl),
  conversation: readConversationSettings(httpClient, engineUrl),
  recall: readRecallSettings(httpClient, engineUrl),
  embedding: readEmbeddingSettings(httpClient, engineUrl),
  modelDownloads: readModelDownloads(httpClient, engineUrl),
  interpretation: readInterpretationSettings(httpClient, engineUrl),
  imports: readImportSettings(httpClient, engineUrl),
  kagi: readKagiSettings(httpClient, engineUrl),
  image: readImageSettings(httpClient, engineUrl),
});

/** The bodies of the app's settings routes, as each route takes its changes. */
const BoardSettingsChange = JsonTaggedUnion({
  SetConcurrency: { concurrency: Schema.NullOr(Schema.Int) },
  MoveProject: { projectId: Schema.String, before: Schema.NullOr(Schema.String) },
  SetRoleModel: { role: ContextAgentGoalModelRole, selection: Schema.NullOr(SentModelSelection) },
});
const EmbeddingChange = JsonTaggedUnion({
  choose: { choice: ContextAgentEmbeddingMode },
  check: {},
});
const ImportChange = JsonTaggedUnion({
  run: {},
  enable: {},
  disable: {},
  restart: {},
  interpret: { interpret: Schema.Boolean },
});
const KagiChange = JsonTaggedUnion({
  register: { key: Schema.String },
  remove: {},
  enable: {},
  disable: {},
});
const ImageChange = JsonTaggedUnion({
  image_generation: { enabled: Schema.Boolean },
  cross_provider_image: { mode: ContextAgentClaudeImageConsent },
});
const ModelDownloadRetry = Schema.Struct({ purpose: EngineModelPurpose });

/**
 * Carries out one settings command in the app, answering the part of the settings it changed;
 * the change reaches clients as an update.
 */
export const runContextAgentEngineSettingsCommand = (
  httpClient: HttpClient.HttpClient,
  engineUrl: string,
  command: ContextAgentEngineSettingsCommand,
): Effect.Effect<ContextAgentEngineSettingsPart, ContextAgentEngineSettingsError> => {
  const post = (part: ContextAgentEngineSettingsPart, path: string, body?: object) =>
    Effect.as(postEngineSetting(httpClient, engineUrl, path, body), part);
  /** A route that takes `changes`; this client's changes always encode. */
  const route =
    <Change, Body extends object>(
      changes: Schema.Codec<Change, Body>,
      part: ContextAgentEngineSettingsPart,
      path: string,
    ) =>
    (change: Change) =>
      Effect.flatMap(Effect.orDie(Schema.encodeEffect(changes)(change)), (body) =>
        post(part, path, body),
      );
  const boardSettings = route(BoardSettingsChange, "goals", "/api/settings/goal-board");
  const model = (path: string, selection: ContextAgentModelSelection | null) =>
    Effect.flatMap(selectionToSend(selection), (sent) => post("goals", path, { model: sent }));
  const embedding = route(EmbeddingChange, "embedding", "/api/settings/embedding");
  const retryModelDownload = route(
    ModelDownloadRetry,
    "modelDownloads",
    "/api/settings/model-downloads/retry",
  );
  const imports = route(ImportChange, "imports", "/api/settings/conversation-imports");
  const kagi = route(KagiChange, "kagi", KAGI_SETTINGS_PATH);
  const image = route(ImageChange, "image", IMAGE_SETTINGS_PATH);
  return ContextAgentEngineSettingsCommand.match(command, {
    SetConcurrency: ({ concurrency }) =>
      boardSettings(BoardSettingsChange.cases.SetConcurrency.make({ concurrency })),
    MoveProject: ({ projectId, before }) =>
      boardSettings(BoardSettingsChange.cases.MoveProject.make({ projectId, before })),
    SetRoleModel: ({ role, selection }) =>
      Effect.flatMap(selectionToSend(selection), (sent) =>
        boardSettings(BoardSettingsChange.cases.SetRoleModel.make({ role, selection: sent })),
      ),
    SetSkillSelectionModel: ({ selection }) => model("/api/settings/skill-selection", selection),
    SetImprovementModel: ({ selection }) => model("/api/settings/improvement-model", selection),
    SetSummaryStart: ({ percent }) =>
      post("conversation", "/api/settings/conversation", { summaryStartPercent: percent }),
    SetCrossProjectMemorySearch: ({ enabled }) =>
      post("recall", "/api/settings/memory-search", { crossProjectMemorySearch: enabled }),
    SetProjectFoundByOthers: ({ projectId, found }) =>
      post("recall", `/api/projects/${encodeURIComponent(projectId)}`, {
        crossProjectMemorySearchExcluded: !found,
      }),
    SetEmbeddingMode: ({ mode }) => embedding(EmbeddingChange.cases.choose.make({ choice: mode })),
    CheckWebGpu: () => embedding(EmbeddingChange.cases.check.make({})),
    RetryModelDownload: ({ purpose }) => retryModelDownload({ purpose }),
    RetryInterpretation: () => post("interpretation", "/api/settings/interpretation/retry"),
    RunImport: () => imports(ImportChange.cases.run.make({})),
    SetConversationImportEnabled: ({ enabled }) =>
      imports(enabled ? ImportChange.cases.enable.make({}) : ImportChange.cases.disable.make({})),
    RestartConversationImport: () => imports(ImportChange.cases.restart.make({})),
    SetImportInterpret: ({ interpret }) =>
      imports(ImportChange.cases.interpret.make({ interpret })),
    RegisterKagiKey: ({ key }) =>
      Effect.andThen(
        keyGoesToThisMachine(engineUrl),
        kagi(KagiChange.cases.register.make({ key })),
      ),
    RemoveKagiKey: () => kagi(KagiChange.cases.remove.make({})),
    SetKagiEnabled: ({ enabled }) =>
      kagi(enabled ? KagiChange.cases.enable.make({}) : KagiChange.cases.disable.make({})),
    SetImageGeneration: ({ enabled }) =>
      image(ImageChange.cases.image_generation.make({ enabled })),
    SetClaudeImageConsent: ({ consent }) =>
      image(ImageChange.cases.cross_provider_image.make({ mode: consent })),
  });
};
