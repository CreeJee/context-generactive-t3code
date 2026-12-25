/**
 * The context-agent app's own settings over its HTTP API (`/api/settings/*`): read into T3's
 * contract a part at a time, and changed by T3's settings commands. Nothing is kept here; every
 * answer is the app's.
 *
 * @module provider-context-agent/server/settings/engineSettings
 */
import {
  ContextAgentAccountProvider,
  type ContextAgentAppSettings,
  ContextAgentAppSettingsCommand,
  type ContextAgentAppSettingsError,
  ContextAgentClaudeImageConsent,
  ContextAgentEmbeddingMode,
  ContextAgentGoalRole,
  type ContextAgentGoalSettings,
  type ContextAgentModelSelection,
} from "@t3tools/contracts/contextAgentSettings";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as HttpClient from "effect/http/HttpClient";

import { JsonTaggedUnion } from "../engineUnion.ts";
import { getAppSetting, postAppSetting, settingsError } from "./appSettingsHttp.ts";
import {
  enginePurposes,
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
export type ContextAgentAppSettingsPart = keyof ContextAgentAppSettings;

/** The app's `kanbanConcurrencyLimit`: the most cards it runs at once. */
const CONCURRENCY_LIMIT = 32;

/** The app's `ModelSelection`: a subscription's model may name its account; an endpoint's must. */
const EngineModelSelection = Schema.Struct({
  provider: ContextAgentAccountProvider,
  account: Schema.optionalKey(Schema.String),
  model: Schema.String,
  reasoningEffort: Schema.String,
});
type EngineModelSelection = typeof EngineModelSelection.Type;

const KanbanSettingsView = Schema.Struct({
  configured: Schema.NullOr(Schema.Int),
  effective: Schema.Int,
  projectOrder: Schema.Array(Schema.String),
  roleModels: Schema.Struct({
    planner: Schema.NullOr(EngineModelSelection),
    executor: Schema.NullOr(EngineModelSelection),
    verifier: Schema.NullOr(EngineModelSelection),
  }),
});

const ModelSettingView = Schema.Struct({ model: Schema.NullOr(EngineModelSelection) });

/** The projects the app shows; archived ones are left out. */
const ProjectsView = Schema.Array(
  Schema.Struct({ id: Schema.String, name: Schema.String, root: Schema.String }),
);

const selectionFromEngine = (
  selection: EngineModelSelection | null,
): ContextAgentModelSelection | null =>
  selection === null
    ? null
    : {
        provider: selection.provider,
        account: selection.account ?? null,
        model: selection.model,
        reasoningEffort: selection.reasoningEffort,
      };

const selectionToEngine = (
  selection: ContextAgentModelSelection | null,
): Effect.Effect<EngineModelSelection | null, ContextAgentAppSettingsError> => {
  if (selection === null) return Effect.succeed(null);
  const { account, ...rest } = selection;
  if (account !== null) return Effect.succeed({ ...rest, account });
  // The app runs an endpoint's model only on the endpoint it names.
  return selection.provider === "openai-compatible"
    ? Effect.fail(settingsError("refused", "Choose the endpoint the model is registered on."))
    : Effect.succeed(rest);
};

/** How the app runs Goals: card concurrency, project order, and its role and helper models. */
export const readContextAgentGoalSettings = Effect.fn("contextAgent.readGoalSettings")(function* (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
) {
  const [kanban, skillRouter, improvement, projects] = yield* Effect.all(
    [
      getAppSetting(httpClient, appUrl, KanbanSettingsView, "/api/settings/kanban"),
      getAppSetting(httpClient, appUrl, ModelSettingView, "/api/settings/skill-router"),
      getAppSetting(httpClient, appUrl, ModelSettingView, "/api/settings/improvement-model"),
      getAppSetting(httpClient, appUrl, ProjectsView, "/api/projects"),
    ],
    { concurrency: "unbounded" },
  );
  const byId = new Map(projects.map((project) => [project.id, project] as const));
  return {
    concurrency: kanban.configured,
    effectiveConcurrency: kanban.effective,
    concurrencyLimit: CONCURRENCY_LIMIT,
    // The order also keeps archived and removed projects, which are not shown.
    projectOrder: kanban.projectOrder.flatMap((id) => {
      const project = byId.get(id);
      return project === undefined ? [] : [{ id, name: project.name, root: project.root }];
    }),
    roleModels: {
      planner: selectionFromEngine(kanban.roleModels.planner),
      executor: selectionFromEngine(kanban.roleModels.executor),
      verifier: selectionFromEngine(kanban.roleModels.verifier),
    },
    skillRouterModel: selectionFromEngine(skillRouter.model),
    improvementModel: selectionFromEngine(improvement.model),
  } satisfies ContextAgentGoalSettings;
});

/** How each part of the settings is read from the app. */
export const contextAgentAppSettingsReaders: {
  readonly [Part in ContextAgentAppSettingsPart]: (
    httpClient: HttpClient.HttpClient,
    appUrl: string,
  ) => Effect.Effect<ContextAgentAppSettings[Part], ContextAgentAppSettingsError>;
} = {
  goals: readContextAgentGoalSettings,
  conversation: readConversationSettings,
  recall: readRecallSettings,
  embedding: readEmbeddingSettings,
  modelDownloads: readModelDownloads,
  interpretation: readInterpretationSettings,
  imports: readImportSettings,
  kagi: readKagiSettings,
  image: readImageSettings,
};

/** The bodies of the app's settings routes, as each route takes its changes. */
const KanbanChange = JsonTaggedUnion({
  SetConcurrency: { concurrency: Schema.NullOr(Schema.Int) },
  MoveProject: { projectId: Schema.String, before: Schema.NullOr(Schema.String) },
  SetRoleModel: { role: ContextAgentGoalRole, selection: Schema.NullOr(EngineModelSelection) },
});
const EmbeddingChange = JsonTaggedUnion({
  choose: { choice: ContextAgentEmbeddingMode },
  check: {},
});
const ImportChange = JsonTaggedUnion({
  run: {},
  enable: {},
  disable: {},
  restart_watch: {},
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
  cross_provider_media: { mode: ContextAgentClaudeImageConsent },
});
const encodeKanbanChange = Schema.encodeEffect(KanbanChange);
const encodeEmbeddingChange = Schema.encodeEffect(EmbeddingChange);
const encodeImportChange = Schema.encodeEffect(ImportChange);
const encodeKagiChange = Schema.encodeEffect(KagiChange);
const encodeImageChange = Schema.encodeEffect(ImageChange);

/**
 * Carries out one settings command in the app, answering the part of the settings it changed;
 * the change reaches clients as an update.
 */
export const runContextAgentAppSettingsCommand = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  command: ContextAgentAppSettingsCommand,
): Effect.Effect<ContextAgentAppSettingsPart, ContextAgentAppSettingsError> => {
  const post = (part: ContextAgentAppSettingsPart, path: string, body?: object) =>
    Effect.as(postAppSetting(httpClient, appUrl, path, body), part);
  /** A route that takes `encode`'s changes; this client's changes always encode. */
  const postEncoded =
    <A, Body extends object>(
      encode: (change: A) => Effect.Effect<Body, Schema.SchemaError>,
      part: ContextAgentAppSettingsPart,
      path: string,
    ) =>
    (change: A) =>
      Effect.flatMap(Effect.orDie(encode(change)), (body) => post(part, path, body));
  const kanban = postEncoded(encodeKanbanChange, "goals", "/api/settings/kanban");
  const model = (path: string, selection: ContextAgentModelSelection | null) =>
    Effect.flatMap(selectionToEngine(selection), (engine) =>
      post("goals", path, { model: engine }),
    );
  const embedding = postEncoded(encodeEmbeddingChange, "embedding", "/api/settings/embedding");
  const imports = postEncoded(encodeImportChange, "imports", "/api/settings/imports");
  const kagi = postEncoded(encodeKagiChange, "kagi", KAGI_SETTINGS_PATH);
  const image = postEncoded(encodeImageChange, "image", IMAGE_SETTINGS_PATH);
  return ContextAgentAppSettingsCommand.match(command, {
    SetConcurrency: ({ concurrency }) =>
      kanban(KanbanChange.cases.SetConcurrency.make({ concurrency })),
    MoveProject: ({ projectId, before }) =>
      kanban(KanbanChange.cases.MoveProject.make({ projectId, before })),
    SetRoleModel: ({ role, selection }) =>
      Effect.flatMap(selectionToEngine(selection), (engine) =>
        kanban(KanbanChange.cases.SetRoleModel.make({ role, selection: engine })),
      ),
    SetSkillRouterModel: ({ selection }) => model("/api/settings/skill-router", selection),
    SetImprovementModel: ({ selection }) => model("/api/settings/improvement-model", selection),
    SetSummaryStart: ({ percent }) =>
      post("conversation", "/api/settings/conversation", { summaryStartPercent: percent }),
    SetCrossProjectRecall: ({ enabled }) =>
      post("recall", "/api/settings/recall", { crossProjectRecall: enabled }),
    SetProjectFoundByOthers: ({ projectId, found }) =>
      post("recall", `/api/projects/${encodeURIComponent(projectId)}`, {
        crossRecallExcluded: !found,
      }),
    SetEmbeddingMode: ({ mode }) => embedding(EmbeddingChange.cases.choose.make({ choice: mode })),
    CheckWebGpu: () => embedding(EmbeddingChange.cases.check.make({})),
    RetryModelDownload: ({ purpose }) =>
      post("modelDownloads", "/api/settings/model-downloads/retry", {
        purpose: enginePurposes[purpose],
      }),
    RetryInterpretation: () => post("interpretation", "/api/settings/interpretation/retry"),
    RunImport: () => imports(ImportChange.cases.run.make({})),
    SetImportWatch: ({ enabled }) =>
      imports(enabled ? ImportChange.cases.enable.make({}) : ImportChange.cases.disable.make({})),
    RestartImportWatch: () => imports(ImportChange.cases.restart_watch.make({})),
    SetImportInterpret: ({ interpret }) =>
      imports(ImportChange.cases.interpret.make({ interpret })),
    RegisterKagiKey: ({ key }) =>
      Effect.andThen(keyGoesToThisMachine(appUrl), kagi(KagiChange.cases.register.make({ key }))),
    RemoveKagiKey: () => kagi(KagiChange.cases.remove.make({})),
    SetKagiEnabled: ({ enabled }) =>
      kagi(enabled ? KagiChange.cases.enable.make({}) : KagiChange.cases.disable.make({})),
    SetImageGeneration: ({ enabled }) =>
      image(ImageChange.cases.image_generation.make({ enabled })),
    SetClaudeImageConsent: ({ consent }) =>
      image(ImageChange.cases.cross_provider_media.make({ mode: consent })),
  });
};
