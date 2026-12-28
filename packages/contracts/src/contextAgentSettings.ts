/**
 * The context-agent app's settings as T3 shows and changes them: its accounts, endpoints and
 * default model, then its own settings. The app keeps every setting, account and key; T3 relays
 * reads and commands and stores none of them.
 */
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  ContextAgentAssumption,
  ContextAgentQuestionBundle,
  ContextAgentQuestionResolution,
  ContextAgentQuestionSuggestedGoal,
  ContextAgentDomainQuestion,
  ContextAgentWikiAdr,
  ContextAgentWikiConflict,
  ContextAgentWikiDomainPage,
  ContextAgentWikiVocabularyTerm,
  ContextAgentWikiOverlayOrigin,
  ContextAgentWikiOverlayStatus,
  ContextAgentWikiProvenance,
} from "./contextAgentBoard.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

export const CONTEXT_AGENT_SETTINGS_WS_METHODS = {
  subscribeAccounts: "contextAgent.subscribeAccounts",
  subscribeModelChoices: "contextAgent.subscribeModelChoices",
  accountCommand: "contextAgent.accountCommand",
  subscribeAppSettings: "contextAgent.subscribeAppSettings",
  appSettingsCommand: "contextAgent.appSettingsCommand",
  readImprovements: "contextAgent.readImprovements",
  improvementScan: "contextAgent.improvementScan",
  readProjectWiki: "contextAgent.readProjectWiki",
  searchProjectMemory: "contextAgent.searchProjectMemory",
  readMemoryEvidence: "contextAgent.readMemoryEvidence",
  answerProjectQuestion: "contextAgent.answerProjectQuestion",
  readProjectKnowledgeJobs: "contextAgent.readProjectKnowledgeJobs",
  runProjectKnowledgeJob: "contextAgent.runProjectKnowledgeJob",
  // The name v0.11.0 clients and servers know it by.
  editProjectVocabulary: "contextAgent.editProjectGlossary",
} as const;

export const ContextAgentSubscribeAccountsInput = Schema.Struct({ instanceId: ProviderInstanceId });
export type ContextAgentSubscribeAccountsInput = typeof ContextAgentSubscribeAccountsInput.Type;

/** A provider the app signs in to with a subscription account. */
export const ContextAgentSubscriptionProvider = Schema.Literals(["openai", "anthropic"]);
export type ContextAgentSubscriptionProvider = typeof ContextAgentSubscriptionProvider.Type;

/** Every provider the app runs models of; an OpenAI-compatible one is an endpoint the user named. */
export const ContextAgentAccountProvider = Schema.Literals([
  "openai",
  "anthropic",
  "openai-compatible",
]);
export type ContextAgentAccountProvider = typeof ContextAgentAccountProvider.Type;

export const ContextAgentSubscriptionAccount = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  /** Runs on its provider use this account. */
  selected: Schema.Boolean,
});
export type ContextAgentSubscriptionAccount = typeof ContextAgentSubscriptionAccount.Type;

export const ContextAgentSubscription = Schema.Struct({
  provider: ContextAgentSubscriptionProvider,
  accounts: Schema.Array(ContextAgentSubscriptionAccount),
});
export type ContextAgentSubscription = typeof ContextAgentSubscription.Type;

/** The `reasoning_effort` values a model offers, and the one a conversation starts on. */
export const ContextAgentReasoningLevels = Schema.Struct({
  options: Schema.Array(Schema.String),
  default: Schema.optionalKey(Schema.String),
});
export type ContextAgentReasoningLevels = typeof ContextAgentReasoningLevels.Type;

/** A model the user registered on an endpoint, with the limits the endpoint may not report. */
export const ContextAgentEndpointModel = Schema.Struct({
  id: Schema.String,
  contextWindow: Schema.Int,
  /** Tokens a request keeps free for the reply; null when the output is unlimited. */
  outputBudget: Schema.NullOr(Schema.Int),
  toolCalling: Schema.Boolean,
  /** Absent until the endpoint's model list suggested it or the user set it. */
  imageInput: Schema.optionalKey(Schema.Boolean),
  /** The efforts the endpoint's model list published for it. */
  publishedReasoning: Schema.optionalKey(ContextAgentReasoningLevels),
  /** The efforts the user wrote; they replace the published ones. */
  userReasoning: Schema.optionalKey(ContextAgentReasoningLevels),
});
export type ContextAgentEndpointModel = typeof ContextAgentEndpointModel.Type;

/** An OpenAI-compatible server registered like an account: a name, an address and a key. */
export const ContextAgentEndpoint = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  baseUrl: Schema.String,
  /** The key itself never leaves the app's keychain. */
  hasApiKey: Schema.Boolean,
  /** New OpenAI-compatible runs use this endpoint. */
  selected: Schema.Boolean,
  models: Schema.Array(ContextAgentEndpointModel),
});
export type ContextAgentEndpoint = typeof ContextAgentEndpoint.Type;

/** A model the app can run when a client names none; an endpoint's names its endpoint. */
export const ContextAgentDefaultModelChoice = Schema.Struct({
  provider: ContextAgentAccountProvider,
  /** The endpoint it is registered on; null for a subscription's model. */
  endpointId: Schema.NullOr(Schema.String),
  model: Schema.String,
  displayName: Schema.String,
  reasoningEfforts: Schema.Array(Schema.String),
  defaultReasoningEffort: Schema.String,
});
export type ContextAgentDefaultModelChoice = typeof ContextAgentDefaultModelChoice.Type;

/** The model the app runs when a client names none: Zed, the CLI, and roles left unset. */
export const ContextAgentDefaultModel = Schema.Struct({
  provider: ContextAgentAccountProvider,
  endpointId: Schema.NullOr(Schema.String),
  model: Schema.String,
  reasoningEffort: Schema.String,
});
export type ContextAgentDefaultModel = typeof ContextAgentDefaultModel.Type;

export const ContextAgentAccounts = Schema.Struct({
  subscriptions: Schema.Array(ContextAgentSubscription),
  endpoints: Schema.Array(ContextAgentEndpoint),
  /** Null until one is chosen. */
  defaultModel: Schema.NullOr(ContextAgentDefaultModel),
  /** Why the default model could not be read; `defaultModel` is null then. */
  defaultModelFailure: Schema.optionalKey(Schema.String),
  /** Always empty: clients before v0.10.0 refuse accounts without it. */
  defaultModelChoices: Schema.optionalKey(Schema.Array(ContextAgentDefaultModelChoice)),
});
export type ContextAgentAccounts = typeof ContextAgentAccounts.Type;

/** A subscription or an endpoint whose models could not be read, and why. */
export const ContextAgentModelListFailure = Schema.Struct({
  provider: ContextAgentAccountProvider,
  endpointId: Schema.NullOr(Schema.String),
  message: Schema.String,
});
export type ContextAgentModelListFailure = typeof ContextAgentModelListFailure.Type;

/**
 * The models a picker offers, read only while one is open. Each subscription and endpoint answers
 * on its own, so `choices` grows while `reading`; one that fails is named in `failures`.
 */
export const ContextAgentModelChoices = Schema.Struct({
  choices: Schema.Array(ContextAgentDefaultModelChoice),
  reading: Schema.Boolean,
  failures: Schema.Array(ContextAgentModelListFailure).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
});
export type ContextAgentModelChoices = typeof ContextAgentModelChoices.Type;

/**
 * The accounts as the app last answered them, one update per change. `Unreachable`: the app did
 * not answer, so nothing can be listed or changed until it runs. `UnknownInstance`: no
 * context-agent provider instance has this id.
 */
export const ContextAgentAccountsUpdate = Schema.TaggedUnion({
  Available: { accounts: ContextAgentAccounts },
  Unreachable: {},
  UnknownInstance: {},
});
export type ContextAgentAccountsUpdate = typeof ContextAgentAccountsUpdate.Type;

/** A model to register on an endpoint, or the new limits of one registered there. */
export const ContextAgentEndpointModelInput = Schema.Struct({
  id: Schema.String,
  contextWindow: Schema.Int,
  outputBudget: Schema.NullOr(Schema.Int),
  toolCalling: Schema.Boolean,
  /** Absent leaves it unset, so the endpoint's model list may still suggest it. */
  imageInput: Schema.optionalKey(Schema.Boolean),
  /** Absent keeps the user's efforts; null removes them, so the published ones apply. */
  userReasoning: Schema.optionalKey(Schema.NullOr(ContextAgentReasoningLevels)),
});
export type ContextAgentEndpointModelInput = typeof ContextAgentEndpointModelInput.Type;

/**
 * What a client asks of the app's accounts. Adding a subscription account is the provider's
 * sign-in, since it runs through the browser; the rest add endpoints and change what is there.
 */
export const ContextAgentAccountCommand = Schema.TaggedUnion({
  /** Runs on its provider use this account or endpoint from then on. */
  SelectAccount: { provider: ContextAgentAccountProvider, accountId: Schema.String },
  RenameAccount: {
    provider: ContextAgentAccountProvider,
    accountId: Schema.String,
    label: Schema.String,
  },
  RemoveAccount: { provider: ContextAgentAccountProvider, accountId: Schema.String },
  /**
   * Registers an endpoint by its address. Absent, the app names it; null registers no key. A key
   * goes only to an app on the same machine as T3's server.
   */
  AddEndpoint: {
    label: Schema.optionalKey(Schema.String),
    baseUrl: Schema.String,
    apiKey: Schema.NullOr(Schema.String),
  },
  /**
   * Moves an endpoint or gives it a new key. Absent keeps the stored key; null removes it. A key
   * goes only to an app on the same machine as T3's server.
   */
  ConnectEndpoint: {
    endpointId: Schema.String,
    baseUrl: Schema.String,
    apiKey: Schema.optionalKey(Schema.NullOr(Schema.String)),
  },
  SaveEndpointModel: { endpointId: Schema.String, model: ContextAgentEndpointModelInput },
  RemoveEndpointModel: { endpointId: Schema.String, modelId: Schema.String },
  /** Sends the model one small request through the endpoint. */
  TestEndpointModel: { endpointId: Schema.String, modelId: Schema.String },
  /** Reads the models the endpoint lists, as suggestions for registering one. */
  DiscoverEndpointModels: { endpointId: Schema.String },
  /** An endpoint's model also makes its endpoint the selected one. */
  SelectDefaultModel: {
    provider: ContextAgentAccountProvider,
    endpointId: Schema.NullOr(Schema.String),
    model: Schema.String,
    reasoningEffort: Schema.String,
  },
});
export type ContextAgentAccountCommand = typeof ContextAgentAccountCommand.Type;

export const ContextAgentAccountCommandInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  command: ContextAgentAccountCommand,
});
export type ContextAgentAccountCommandInput = typeof ContextAgentAccountCommandInput.Type;

/** A model an endpoint lists, with what it says about the model. */
export const ContextAgentDiscoveredModel = Schema.Struct({
  id: Schema.String,
  imageInput: Schema.optionalKey(Schema.Boolean),
  contextWindow: Schema.optionalKey(Schema.Int),
  reasoning: Schema.optionalKey(ContextAgentReasoningLevels),
});
export type ContextAgentDiscoveredModel = typeof ContextAgentDiscoveredModel.Type;

/**
 * What a command did. A change answers `Changed`; the accounts subscription carries the result.
 * A test answers `Tested` once the model replied, and discovery the models the endpoint lists.
 */
export const ContextAgentAccountCommandResult = Schema.TaggedUnion({
  Changed: {},
  Tested: {},
  Discovered: { models: Schema.Array(ContextAgentDiscoveredModel) },
});
export type ContextAgentAccountCommandResult = typeof ContextAgentAccountCommandResult.Type;

/**
 * Why an account command did nothing. `unknown_instance`: no context-agent provider instance has
 * this id. `unreachable`: the app did not answer. `not_loopback`: a key was not sent, because the
 * app is not on this machine. `refused`: the app refused; the message says why.
 */
export class ContextAgentAccountError extends Schema.TaggedError<ContextAgentAccountError>()(
  "ContextAgentAccountError",
  {
    reason: Schema.Literals(["unknown_instance", "unreachable", "not_loopback", "refused"]),
    message: Schema.String,
  },
) {}

export const ContextAgentSubscribeAppSettingsInput = Schema.Struct({
  instanceId: ProviderInstanceId,
});
export type ContextAgentSubscribeAppSettingsInput =
  typeof ContextAgentSubscribeAppSettingsInput.Type;

/**
 * A model the app runs for a role, as the app stores it. `account` names the subscription account
 * the model runs on, or null to follow the provider's account in use; an OpenAI-compatible model
 * names the endpoint it is registered on.
 */
export const ContextAgentModelSelection = Schema.Struct({
  provider: ContextAgentAccountProvider,
  account: Schema.NullOr(Schema.String),
  model: Schema.String,
  reasoningEffort: Schema.String,
});
export type ContextAgentModelSelection = typeof ContextAgentModelSelection.Type;

/** The roles a Goal's board runs: writing the Plan, carrying out a card, and judging the result. */
export const ContextAgentGoalRole = Schema.Literals(["planner", "executor", "verifier"]);
export type ContextAgentGoalRole = typeof ContextAgentGoalRole.Type;

/** A project the app has, in the order its Goals' cards get free slots. */
export const ContextAgentOrderedProject = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  /** The project's folder, which tells apart projects of the same name. */
  root: Schema.String,
});
export type ContextAgentOrderedProject = typeof ContextAgentOrderedProject.Type;

/** How the app runs Goals on a board, and the models it runs them and skill searches with. */
export const ContextAgentGoalSettings = Schema.Struct({
  /** Cards of every Goal that run at once: the number set, or null for the machine's default. */
  concurrency: Schema.NullOr(Schema.Int),
  /** The number the app runs now, the machine's default when none is set. */
  effectiveConcurrency: Schema.Int,
  /** The most cards the app runs at once. */
  concurrencyLimit: Schema.Int,
  /** The projects the app shows, the first one's cards first. */
  projectOrder: Schema.Array(ContextAgentOrderedProject),
  /** Each role's model; null runs the role on the app's default model. */
  roleModels: Schema.Struct({
    planner: Schema.NullOr(ContextAgentModelSelection),
    executor: Schema.NullOr(ContextAgentModelSelection),
    verifier: Schema.NullOr(ContextAgentModelSelection),
  }),
  /** The model that picks the skills a search found for the task; null leaves the search's order. */
  skillRouterModel: Schema.NullOr(ContextAgentModelSelection),
  /** The model that reads a project's repeated corrections and failures; null runs the default. */
  improvementModel: Schema.NullOr(ContextAgentModelSelection),
});
export type ContextAgentGoalSettings = typeof ContextAgentGoalSettings.Type;

/** How a long conversation is sent to the model. */
export const ContextAgentConversationSettings = Schema.Struct({
  /**
   * How full the model's context gets, in percent from 0 to 50, before earlier messages are sent as
   * a summary. The full text stays in memory for the model to read again.
   */
  summaryStartPercent: Schema.Int,
});
export type ContextAgentConversationSettings = typeof ContextAgentConversationSettings.Type;

/** A project the app shows, and whether other projects' memory search finds its conversations. */
export const ContextAgentRecallProject = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  /** The project's folder, which tells apart projects of the same name. */
  root: Schema.String,
  /** False keeps this project's conversations out of other projects' search. */
  foundByOtherProjects: Schema.Boolean,
});
export type ContextAgentRecallProject = typeof ContextAgentRecallProject.Type;

/** Where a conversation's memory search may look. */
export const ContextAgentRecallSettings = Schema.Struct({
  /** Search also finds other projects' conversations, except projects that opted out. */
  crossProjectRecall: Schema.Boolean,
  /** The projects the app shows, in the app's order. */
  projects: Schema.Array(ContextAgentRecallProject),
});
export type ContextAgentRecallSettings = typeof ContextAgentRecallSettings.Type;

/** Where the app makes the vectors memory search finds by meaning with; `auto` is `gpu`. */
export const ContextAgentEmbeddingMode = Schema.Literals(["auto", "cpu", "gpu"]);
export type ContextAgentEmbeddingMode = typeof ContextAgentEmbeddingMode.Type;

/**
 * What makes the vectors now. `Local`: the app's own model in `mode`, on `device` once loaded
 * (a `gpu` model on the CPU when WebGPU is missing). `Other`: an embedder the app does not run.
 */
export const ContextAgentEmbeddingRunner = Schema.TaggedUnion({
  Local: {
    mode: Schema.Literals(["cpu", "gpu"]),
    device: Schema.NullOr(Schema.Literals(["cpu", "webgpu"])),
  },
  Other: {},
});
export type ContextAgentEmbeddingRunner = typeof ContextAgentEmbeddingRunner.Type;

/** Why WebGPU could not run the embedding model; `other` for a cause the app did not name. */
export const ContextAgentWebGpuFailure = Schema.Literals([
  "noDevice",
  "workerLoadFailed",
  "workerRunFailed",
  "workerLost",
  "testFailed",
  "other",
]);
export type ContextAgentWebGpuFailure = typeof ContextAgentWebGpuFailure.Type;

/** The app's last check whether WebGPU runs the embedding model. Times are ISO 8601. */
export const ContextAgentWebGpuCheck = Schema.TaggedUnion({
  Unchecked: {},
  Checking: {},
  Available: { checkedAt: Schema.String },
  Unavailable: { checkedAt: Schema.String, failure: ContextAgentWebGpuFailure },
});
export type ContextAgentWebGpuCheck = typeof ContextAgentWebGpuCheck.Type;

/** The app's automatic check of memory links that earlier versions left wrong. */
export const ContextAgentMemoryRepair = Schema.Struct({
  status: Schema.Literals(["pending", "running", "completed", "failed"]),
  repairedEdges: Schema.Int,
  suppressedEdges: Schema.Int,
  retiredTopics: Schema.Int,
  /** The app's words for a failed check. */
  error: Schema.NullOr(Schema.String),
});
export type ContextAgentMemoryRepair = typeof ContextAgentMemoryRepair.Type;

/** How the app makes memory's vectors. */
export const ContextAgentEmbeddingSettings = Schema.Struct({
  mode: ContextAgentEmbeddingMode,
  runner: ContextAgentEmbeddingRunner,
  /** The mode the app runs in after its next start. */
  nextMode: Schema.Literals(["cpu", "gpu"]),
  webGpu: ContextAgentWebGpuCheck,
  /** Statements that have no vector yet. */
  unindexed: Schema.Int,
  repair: ContextAgentMemoryRepair,
});
export type ContextAgentEmbeddingSettings = typeof ContextAgentEmbeddingSettings.Type;

/** What a model the app downloads is for. */
export const ContextAgentModelPurpose = Schema.Literals(["embedding", "rerank", "gpuCheck"]);
export type ContextAgentModelPurpose = typeof ContextAgentModelPurpose.Type;

/**
 * A model the app is downloading or failed to. `totalBytes` is 0 while the sizes are unknown;
 * `loadedBytes` reaching it means the files are in and the model is loading.
 */
export const ContextAgentModelDownload = Schema.TaggedUnion({
  Downloading: {
    purpose: ContextAgentModelPurpose,
    model: Schema.String,
    loadedBytes: Schema.Number,
    totalBytes: Schema.Number,
    secondsLeft: Schema.NullOr(Schema.Number),
  },
  Failed: { purpose: ContextAgentModelPurpose, model: Schema.String },
});
export type ContextAgentModelDownload = typeof ContextAgentModelDownload.Type;

/** Statements the model could not give topics and corrections, so search may show stale ones. */
export const ContextAgentInterpretationSettings = Schema.Struct({ failed: Schema.Int });
export type ContextAgentInterpretationSettings = typeof ContextAgentInterpretationSettings.Type;

/** A coding agent whose conversations on this computer the app imports into memory. */
export const ContextAgentImportSource = Schema.Literals(["claudeCode", "codex"]);
export type ContextAgentImportSource = typeof ContextAgentImportSource.Type;

export const ContextAgentImportedSource = Schema.Struct({
  source: ContextAgentImportSource,
  /** The folder its conversations are read from. */
  root: Schema.String,
  transcripts: Schema.Int,
  migrated: Schema.Int,
  /** Memory nodes the import wrote. */
  nodes: Schema.Int,
  failed: Schema.Int,
});
export type ContextAgentImportedSource = typeof ContextAgentImportedSource.Type;

/** Why the conversations of a folder were not imported: the folder cannot be a project. */
export const ContextAgentUnplacedReason = Schema.Literals([
  "missing",
  "notFolder",
  // The folder holds the app's storage folder, or sits inside it.
  "overlapsAppStorage",
  "unknownConversation",
  "noProject",
  "other",
]);
export type ContextAgentUnplacedReason = typeof ContextAgentUnplacedReason.Type;

export const ContextAgentUnplacedFolder = Schema.Struct({
  folder: Schema.String,
  reason: ContextAgentUnplacedReason,
  transcripts: Schema.Int,
});
export type ContextAgentUnplacedFolder = typeof ContextAgentUnplacedFolder.Type;

/** Why a conversation file could not be imported; the next import tries again. */
export const ContextAgentImportFailureReason = Schema.Literals([
  "unreadable",
  "notFound",
  "permissionDenied",
  "badFormat",
  "decompressFailed",
  "storeFailed",
  "unexpected",
  "interrupted",
  "other",
]);
export type ContextAgentImportFailureReason = typeof ContextAgentImportFailureReason.Type;

export const ContextAgentImportFailure = Schema.Struct({
  source: ContextAgentImportSource,
  path: Schema.String,
  reasons: Schema.Array(ContextAgentImportFailureReason),
});
export type ContextAgentImportFailure = typeof ContextAgentImportFailure.Type;

/** The last import pass. Times are ISO 8601. */
export const ContextAgentImportActivity = Schema.TaggedUnion({
  Running: {
    checked: Schema.Int,
    total: Schema.Int,
    written: Schema.Int,
    failed: Schema.Int,
    startedAt: Schema.String,
  },
  Finished: {
    checked: Schema.Int,
    total: Schema.Int,
    written: Schema.Int,
    failed: Schema.Int,
    startedAt: Schema.String,
    finishedAt: Schema.String,
  },
  /** `reason`: the pass did not start, could not count, failed reading, or was lost. */
  Crashed: {
    startedAt: Schema.String,
    finishedAt: Schema.String,
    reason: Schema.Literals(["start", "count", "pass", "lost"]),
  },
});
export type ContextAgentImportActivity = typeof ContextAgentImportActivity.Type;

/**
 * The health of the import that runs every five minutes. `Exhausted` stopped retrying after the
 * same failure; it and `Defected` start again only when asked.
 */
export const ContextAgentImportWatch = Schema.TaggedUnion({
  Healthy: {},
  Retrying: { attempt: Schema.Int, of: Schema.Int },
  Exhausted: { error: Schema.String },
  Defected: {},
});
export type ContextAgentImportWatch = typeof ContextAgentImportWatch.Type;

/** How the app imports Claude Code's and Codex CLI's conversations on this computer. */
export const ContextAgentImportSettings = Schema.Struct({
  /** New conversations are imported every five minutes. */
  watching: Schema.Boolean,
  /** Imported statements are interpreted like the app's own. */
  interpret: Schema.Boolean,
  sources: Schema.Array(ContextAgentImportedSource),
  unplaced: Schema.Array(ContextAgentUnplacedFolder),
  failures: Schema.Array(ContextAgentImportFailure),
  /** Imported statements not searchable by meaning yet. */
  unindexed: Schema.Int,
  activity: Schema.NullOr(ContextAgentImportActivity),
  /** Null while not watching or before the first pass. */
  watch: Schema.NullOr(ContextAgentImportWatch),
});
export type ContextAgentImportSettings = typeof ContextAgentImportSettings.Type;

/**
 * Kagi's web search and page reading, which the app's models call when they need them, in every
 * project. The key itself is never read back.
 */
export const ContextAgentKagiSettings = Schema.TaggedUnion({
  NoKey: {},
  /** Kagi runs only while it is on. */
  KeyRegistered: { enabled: Schema.Boolean },
  /** The app could not read this computer's keychain, so whether a key is there is not known. */
  KeychainUnavailable: {},
});
export type ContextAgentKagiSettings = typeof ContextAgentKagiSettings.Type;

/** Whether a Claude conversation's image prompt goes to OpenAI: never, after asking, or always. */
export const ContextAgentClaudeImageConsent = Schema.Literals(["disabled", "ask", "always"]);
export type ContextAgentClaudeImageConsent = typeof ContextAgentClaudeImageConsent.Type;

/**
 * Image generation, which the `/image` command runs with OpenAI after asking, at a cost for each
 * image. Claude makes no images, so a Claude conversation's image needs its own consent.
 */
export const ContextAgentImageSettings = Schema.Struct({
  enabled: Schema.Boolean,
  claudeConsent: ContextAgentClaudeImageConsent,
});
export type ContextAgentImageSettings = typeof ContextAgentImageSettings.Type;

/** The app's own settings, which apply to every project and client; each key is read on its own. */
export const ContextAgentAppSettings = Schema.Struct({
  goals: ContextAgentGoalSettings,
  conversation: ContextAgentConversationSettings,
  recall: ContextAgentRecallSettings,
  embedding: ContextAgentEmbeddingSettings,
  modelDownloads: Schema.Array(ContextAgentModelDownload),
  interpretation: ContextAgentInterpretationSettings,
  imports: ContextAgentImportSettings,
  kagi: ContextAgentKagiSettings,
  image: ContextAgentImageSettings,
});
export type ContextAgentAppSettings = typeof ContextAgentAppSettings.Type;

/**
 * The app's settings as it last answered them, one update per change. `Unreachable` and
 * `UnknownInstance` mean what they mean for the accounts.
 */
export const ContextAgentAppSettingsUpdate = Schema.TaggedUnion({
  Available: { settings: ContextAgentAppSettings },
  Unreachable: {},
  UnknownInstance: {},
});
export type ContextAgentAppSettingsUpdate = typeof ContextAgentAppSettingsUpdate.Type;

/** What a client changes in the app's settings; the settings subscription carries the result. */
export const ContextAgentAppSettingsCommand = Schema.TaggedUnion({
  /** Null goes back to the machine's default. */
  SetConcurrency: { concurrency: Schema.NullOr(Schema.Int) },
  /** Puts the project in front of `before`, or last when it is null. */
  MoveProject: { projectId: Schema.String, before: Schema.NullOr(Schema.String) },
  /** Null runs the role on the app's default model. */
  SetRoleModel: {
    role: ContextAgentGoalRole,
    selection: Schema.NullOr(ContextAgentModelSelection),
  },
  /** Null turns skill picking off. */
  SetSkillRouterModel: { selection: Schema.NullOr(ContextAgentModelSelection) },
  /** Null reads improvements with the app's default model. */
  SetImprovementModel: { selection: Schema.NullOr(ContextAgentModelSelection) },
  /** From 0 to 50; applies from the next answer. */
  SetSummaryStart: { percent: Schema.Int },
  SetCrossProjectRecall: { enabled: Schema.Boolean },
  /** False keeps the project's conversations out of other projects' search. */
  SetProjectFoundByOthers: { projectId: Schema.String, found: Schema.Boolean },
  /** Applies when the app next starts. */
  SetEmbeddingMode: { mode: ContextAgentEmbeddingMode },
  CheckWebGpu: {},
  /** Downloads the model again when its download failed. */
  RetryModelDownload: { purpose: ContextAgentModelPurpose },
  /** Interprets the failed statements again, a few after each answer. */
  RetryInterpretation: {},
  /** Starts an import pass; the settings follow its progress. */
  RunImport: {},
  /** Turning it on also imports what is there now. */
  SetImportWatch: { enabled: Schema.Boolean },
  RestartImportWatch: {},
  SetImportInterpret: { interpret: Schema.Boolean },
  /**
   * Stores the key in the app's keychain, leaving Kagi off. A key goes only to an app on the same
   * machine as T3's server.
   */
  RegisterKagiKey: { key: Schema.String },
  /** Deletes the key and turns Kagi off. */
  RemoveKagiKey: {},
  /** Turning it on needs a registered key. */
  SetKagiEnabled: { enabled: Schema.Boolean },
  /** `/image` makes images only while this is on. */
  SetImageGeneration: { enabled: Schema.Boolean },
  SetClaudeImageConsent: { consent: ContextAgentClaudeImageConsent },
});
export type ContextAgentAppSettingsCommand = typeof ContextAgentAppSettingsCommand.Type;

export const ContextAgentAppSettingsCommandInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  command: ContextAgentAppSettingsCommand,
});
export type ContextAgentAppSettingsCommandInput = typeof ContextAgentAppSettingsCommandInput.Type;

/**
 * Why a settings command did nothing. The reasons are the account commands': no such instance,
 * a silent app, a key kept from an app on another machine, or the app's refusal.
 */
export class ContextAgentAppSettingsError extends Schema.TaggedError<ContextAgentAppSettingsError>()(
  "ContextAgentAppSettingsError",
  {
    reason: Schema.Literals(["unknown_instance", "unreachable", "not_loopback", "refused"]),
    message: Schema.String,
  },
) {}

/** Why the app's improvement scan stopped short; `other` is a cause T3 has no words for. */
export const ContextAgentImprovementFailure = Schema.Literals([
  "storage",
  "report",
  "embedding",
  "modelUnavailable",
  "modelUnreachable",
  "internal",
  "other",
]);
export type ContextAgentImprovementFailure = typeof ContextAgentImprovementFailure.Type;

const ContextAgentScanProgress = Schema.Struct({ done: Schema.Int, total: Schema.Int });

/** Where the app's scan of the open projects' history stands. */
export const ContextAgentImprovementScanState = Schema.TaggedUnion({
  Idle: {},
  /** `repositories.total` stays 0 until the signals are grouped. */
  Running: {
    startedAt: Schema.String,
    repositories: ContextAgentScanProgress,
    items: ContextAgentScanProgress,
  },
  Failed: { failure: ContextAgentImprovementFailure, at: Schema.String },
  /** Stopped by the user; nothing of that scan was recorded, and the last result stays. */
  Stopped: { at: Schema.String },
});
export type ContextAgentImprovementScanState = typeof ContextAgentImprovementScanState.Type;

/** A repeated correction, a tool call that kept failing, or a board card that failed. */
export const ContextAgentImprovementSource = Schema.Literals([
  "correction",
  "toolFailure",
  "cardFailure",
]);
export type ContextAgentImprovementSource = typeof ContextAgentImprovementSource.Type;

/** What the model made of an item: the instruction to add to the agent guidance and the change to make, or nothing. */
export const ContextAgentImprovementReading = Schema.TaggedUnion({
  Interpreted: {
    rule: Schema.String,
    change: Schema.optional(Schema.String),
  },
  NotInterpreted: {},
});
export type ContextAgentImprovementReading = typeof ContextAgentImprovementReading.Type;

export const ContextAgentImprovementItem = Schema.Struct({
  id: Schema.String,
  source: ContextAgentImprovementSource,
  /** The model's title when it read the item, otherwise the grouping's label. */
  title: Schema.String,
  /** How many signals it groups. */
  count: Schema.Int,
  reading: ContextAgentImprovementReading,
});
export type ContextAgentImprovementItem = typeof ContextAgentImprovementItem.Type;

/** One repository's work specification: the Markdown document and the items in it. */
export const ContextAgentImprovementReport = Schema.Struct({
  repository: Schema.String,
  /** Where the app wrote the document. */
  file: Schema.String,
  markdown: Schema.String,
  items: Schema.Array(ContextAgentImprovementItem),
});
export type ContextAgentImprovementReport = typeof ContextAgentImprovementReport.Type;

export const ContextAgentImprovementScan = Schema.Struct({
  generatedAt: Schema.String,
  reports: Schema.Array(ContextAgentImprovementReport),
});
export type ContextAgentImprovementScan = typeof ContextAgentImprovementScan.Type;

/**
 * The app's improvements, read only when a client asks: they are large and change only while a
 * scan runs. `Unreadable`: the app could not read the projects' history (`storage`) or its
 * recorded documents (`report`).
 */
export const ContextAgentImprovements = Schema.TaggedUnion({
  /** `scan` is the last recorded result, null before the first. */
  Read: {
    state: ContextAgentImprovementScanState,
    scan: Schema.NullOr(ContextAgentImprovementScan),
  },
  Unreadable: { failure: Schema.Literals(["storage", "report", "other"]) },
});
export type ContextAgentImprovements = typeof ContextAgentImprovements.Type;

export const ContextAgentReadImprovementsInput = Schema.Struct({ instanceId: ProviderInstanceId });
export type ContextAgentReadImprovementsInput = typeof ContextAgentReadImprovementsInput.Type;

/** Starts a scan, which reads items with the improvement model, or stops the running one. */
export const ContextAgentImprovementScanCommand = Schema.TaggedUnion({ Start: {}, Stop: {} });
export type ContextAgentImprovementScanCommand = typeof ContextAgentImprovementScanCommand.Type;

export const ContextAgentImprovementScanInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  command: ContextAgentImprovementScanCommand,
});
export type ContextAgentImprovementScanInput = typeof ContextAgentImprovementScanInput.Type;

/** Non-normative reusable domain background knowledge (`split-wiki` Knowledge/ layer). */
export const ContextAgentWikiKnowledgeArticle = Schema.Struct({
  slug: Schema.String,
  title: Schema.String,
  summary: Schema.String,
  body: Schema.String,
  provenance: ContextAgentWikiProvenance,
  relatedDomainSlugs: Schema.Array(Schema.String),
  fromOverlay: Schema.Boolean,
});
export type ContextAgentWikiKnowledgeArticle = typeof ContextAgentWikiKnowledgeArticle.Type;

export const ContextAgentChallengedProvenance = Schema.Struct({
  nodeId: Schema.String,
  appliedCount: Schema.Int,
  unconfirmedCount: Schema.Int,
  latestReason: Schema.NullOr(Schema.String),
  latestChallengingNodeId: Schema.NullOr(Schema.String),
});
export type ContextAgentChallengedProvenance = typeof ContextAgentChallengedProvenance.Type;

export const ContextAgentProjectOverlaySummary = Schema.Struct({
  goalInstanceId: Schema.String,
  sessionId: Schema.NullOr(Schema.String),
  sessionTitle: Schema.NullOr(Schema.String),
  origin: ContextAgentWikiOverlayOrigin,
  /**
   * The user changed the entry by hand. `origin` is `wiki_proposal` then, since clients before
   * v0.10.0 refuse a wiki with an origin they do not know.
   */
  editedByUser: Schema.optionalKey(Schema.Boolean),
  status: ContextAgentWikiOverlayStatus,
  baseRevisionAtOpen: Schema.Int,
  openedAt: Schema.String,
  promotedRevision: Schema.NullOr(Schema.Int),
  entryCount: Schema.Int,
  conflictCount: Schema.Int,
});
export type ContextAgentProjectOverlaySummary = typeof ContextAgentProjectOverlaySummary.Type;

export const ContextAgentProjectQuestion = Schema.Struct({
  goalInstanceId: Schema.String,
  sessionId: Schema.NullOr(Schema.String),
  sessionTitle: Schema.NullOr(Schema.String),
  goalStatus: Schema.NullOr(Schema.String),
  savedAt: Schema.String,
  question: ContextAgentDomainQuestion,
});
export type ContextAgentProjectQuestion = typeof ContextAgentProjectQuestion.Type;

export const ContextAgentProjectAssumption = Schema.Struct({
  goalInstanceId: Schema.String,
  sessionId: Schema.NullOr(Schema.String),
  sessionTitle: Schema.NullOr(Schema.String),
  assumption: ContextAgentAssumption,
});
export type ContextAgentProjectAssumption = typeof ContextAgentProjectAssumption.Type;

/** One term or phrase of a project's vocabulary; a term with a code name lives in the wiki. */
export const ContextAgentProjectVocabularyEntry = Schema.Struct({
  term: Schema.String,
  codeTerm: Schema.NullOr(Schema.String),
  meaning: Schema.String,
  forbiddenSynonyms: Schema.Array(Schema.String),
});
export type ContextAgentProjectVocabularyEntry = typeof ContextAgentProjectVocabularyEntry.Type;

export const ContextAgentProjectWikiData = Schema.Struct({
  projectId: Schema.String,
  baseRevision: Schema.Int,
  selectedGoalInstanceId: Schema.NullOr(Schema.String),
  overlayStatus: Schema.NullOr(ContextAgentWikiOverlayStatus),
  domainPages: Schema.Array(ContextAgentWikiDomainPage),
  knowledgeArticles: Schema.Array(ContextAgentWikiKnowledgeArticle),
  adrs: Schema.Array(ContextAgentWikiAdr),
  vocabularyTerms: Schema.Array(ContextAgentWikiVocabularyTerm),
  /** The wiki's terms and the saved ones as one list; null from an app that cannot change them. */
  vocabulary: Schema.NullOr(Schema.Array(ContextAgentProjectVocabularyEntry)).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  diffSummaryMarkdown: Schema.String,
  conflicts: Schema.Array(ContextAgentWikiConflict),
  overlays: Schema.Array(ContextAgentProjectOverlaySummary),
  challengedProvenance: Schema.Array(ContextAgentChallengedProvenance),
  questions: Schema.Array(ContextAgentProjectQuestion),
  assumptions: Schema.Array(ContextAgentProjectAssumption),
  openBundles: Schema.Array(ContextAgentQuestionBundle),
  openAllCopyText: Schema.String,
  markdownFiles: Schema.Record(Schema.String, Schema.String),
}).pipe(Schema.encodeKeys({ vocabularyTerms: "glossaryTerms", vocabulary: "glossary" }));
export type ContextAgentProjectWikiData = typeof ContextAgentProjectWikiData.Type;

export const ContextAgentProjectWikiResult = Schema.TaggedUnion({
  Available: { wiki: ContextAgentProjectWikiData },
  Unsupported: {},
});
export type ContextAgentProjectWikiResult = typeof ContextAgentProjectWikiResult.Type;

export const ContextAgentReadProjectWikiInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  projectId: Schema.String,
  goalInstanceId: Schema.optionalKey(Schema.String),
});
export type ContextAgentReadProjectWikiInput = typeof ContextAgentReadProjectWikiInput.Type;

export const ContextAgentMemoryKindFilter = Schema.Literals([
  "curated",
  "all",
  "topic",
  "note",
  "statement",
  "plan",
  "observation",
]);
export type ContextAgentMemoryKindFilter = typeof ContextAgentMemoryKindFilter.Type;

export const ContextAgentTopicSummary = Schema.Struct({
  topicId: Schema.String,
  label: Schema.String,
  linkedCount: Schema.Int,
});
export type ContextAgentTopicSummary = typeof ContextAgentTopicSummary.Type;

export const ContextAgentMemoryNodeKind = Schema.Literals([
  "user",
  "assistant",
  "tool_call",
  "tool_result",
  "file_observation",
  "topic",
  "note",
  "plan",
]);
export type ContextAgentMemoryNodeKind = typeof ContextAgentMemoryNodeKind.Type;

export const ContextAgentMemorySearchItem = Schema.Struct({
  nodeId: Schema.String,
  projectId: Schema.String,
  projectName: Schema.String,
  fromOtherProject: Schema.Boolean,
  sessionId: Schema.NullOr(Schema.String),
  sessionTitle: Schema.NullOr(Schema.String),
  kind: ContextAgentMemoryNodeKind,
  isNote: Schema.Boolean,
  createdAt: Schema.String,
  snippet: Schema.String,
  matchedSpan: Schema.NullOr(Schema.Struct({ offset: Schema.Int, length: Schema.Int })),
  score: Schema.NullOr(Schema.Finite),
  latest: Schema.Literals(["unchanged", "superseded", "branched"]),
  supersededBy: Schema.Array(Schema.String),
  unconfirmedChallenges: Schema.Array(Schema.String),
  topics: Schema.Array(Schema.String),
});
export type ContextAgentMemorySearchItem = typeof ContextAgentMemorySearchItem.Type;

export const ContextAgentProjectMemoryData = Schema.Struct({
  projectId: Schema.String,
  query: Schema.String,
  mode: Schema.Literals(["search", "browse"]),
  counts: Schema.Struct({
    totalNodes: Schema.Int,
    topicCount: Schema.Int,
    noteCount: Schema.Int,
    planCount: Schema.Int,
    challengedCount: Schema.Int,
  }),
  topTopics: Schema.Array(ContextAgentTopicSummary),
  activeTopic: Schema.NullOr(Schema.String),
  hasMore: Schema.Boolean,
  nextBeforeSeq: Schema.NullOr(Schema.Int),
  items: Schema.Array(ContextAgentMemorySearchItem),
});
export type ContextAgentProjectMemoryData = typeof ContextAgentProjectMemoryData.Type;

export const ContextAgentProjectMemoryResult = Schema.TaggedUnion({
  Available: { memory: ContextAgentProjectMemoryData },
  Unsupported: {},
});
export type ContextAgentProjectMemoryResult = typeof ContextAgentProjectMemoryResult.Type;

export const ContextAgentSearchProjectMemoryInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  projectId: Schema.String,
  query: Schema.optionalKey(Schema.String),
  kind: Schema.optionalKey(ContextAgentMemoryKindFilter),
  topic: Schema.optionalKey(Schema.String),
  beforeSeq: Schema.optionalKey(Schema.Int),
  crossProject: Schema.optionalKey(Schema.Boolean),
  challengedOnly: Schema.optionalKey(Schema.Boolean),
  limit: Schema.optionalKey(Schema.Int),
});
export type ContextAgentSearchProjectMemoryInput = typeof ContextAgentSearchProjectMemoryInput.Type;

export const ContextAgentKnowledgeJobFailure = Schema.Literals([
  "storage",
  "embedding",
  "modelUnavailable",
  "modelUnreachable",
  "internal",
  "other",
]);
export type ContextAgentKnowledgeJobFailure = typeof ContextAgentKnowledgeJobFailure.Type;

export const ContextAgentKnowledgeCoverage = Schema.Struct({
  eligibleStatements: Schema.Int,
  trackedStatements: Schema.Int,
  pendingStatements: Schema.Int,
  unqueuedStatements: Schema.Int,
  failedStatements: Schema.Int,
  unembeddedNodes: Schema.Int,
});
export type ContextAgentKnowledgeCoverage = typeof ContextAgentKnowledgeCoverage.Type;

export const ContextAgentKnowledgeTrackingState = Schema.TaggedUnion({
  Idle: {},
  Running: {
    startedAt: Schema.String,
    phase: Schema.Literals(["indexing", "interpreting"]),
    done: Schema.Int,
    total: Schema.Int,
    topicsAdded: Schema.Int,
    correctionsAdded: Schema.Int,
    failedInRun: Schema.Int,
  },
  Completed: {
    startedAt: Schema.String,
    completedAt: Schema.String,
    processed: Schema.Int,
    topicsAdded: Schema.Int,
    correctionsAdded: Schema.Int,
    failedInRun: Schema.Int,
  },
  Failed: {
    failure: ContextAgentKnowledgeJobFailure,
    at: Schema.String,
    processed: Schema.Int,
  },
  Stopped: {
    at: Schema.String,
    processed: Schema.Int,
  },
});
export type ContextAgentKnowledgeTrackingState = typeof ContextAgentKnowledgeTrackingState.Type;

export const ContextAgentWikiCompileAdded = Schema.Struct({
  domainPages: Schema.Int,
  domainRules: Schema.Int,
  knowledgeArticles: Schema.Int,
  adrs: Schema.Int,
  vocabularyTerms: Schema.Int,
}).pipe(Schema.encodeKeys({ vocabularyTerms: "glossaryTerms" }));
export type ContextAgentWikiCompileAdded = typeof ContextAgentWikiCompileAdded.Type;

export const ContextAgentWikiCompileState = Schema.TaggedUnion({
  Idle: {},
  Running: {
    startedAt: Schema.String,
    phase: Schema.Literals(["gathering", "proposing", "saving_proposal"]),
    clustersDone: Schema.Int,
    clustersTotal: Schema.Int,
    entriesPrepared: Schema.Int,
  },
  Completed: {
    startedAt: Schema.String,
    completedAt: Schema.String,
    clustersProcessed: Schema.Int,
    added: ContextAgentWikiCompileAdded,
    skippedImpure: Schema.Int,
    skippedWithoutUserStatement: Schema.Int,
    skippedNonReusableKnowledge: Schema.Int,
  },
  Failed: {
    failure: ContextAgentKnowledgeJobFailure,
    at: Schema.String,
  },
  Stopped: {
    at: Schema.String,
  },
});
export type ContextAgentWikiCompileState = typeof ContextAgentWikiCompileState.Type;

export const ContextAgentWikiProposal = Schema.Struct({
  proposalId: Schema.String,
  openedAt: Schema.String,
  entryCount: Schema.Int,
});
export type ContextAgentWikiProposal = typeof ContextAgentWikiProposal.Type;

export const ContextAgentProjectKnowledgeJobsData = Schema.Struct({
  projectId: Schema.String,
  coverage: ContextAgentKnowledgeCoverage,
  tracking: ContextAgentKnowledgeTrackingState,
  wikiCompilation: ContextAgentWikiCompileState,
  pendingWikiProposals: Schema.Array(ContextAgentWikiProposal),
});
export type ContextAgentProjectKnowledgeJobsData = typeof ContextAgentProjectKnowledgeJobsData.Type;

export const ContextAgentProjectKnowledgeJobsResult = Schema.TaggedUnion({
  Available: { jobs: ContextAgentProjectKnowledgeJobsData },
  Unsupported: {},
});
export type ContextAgentProjectKnowledgeJobsResult =
  typeof ContextAgentProjectKnowledgeJobsResult.Type;

export const ContextAgentProjectKnowledgeJobCommand = Schema.TaggedUnion({
  StartTracking: { retryFailed: Schema.optionalKey(Schema.Boolean) },
  StopTracking: {},
  StartWiki: {},
  StopWiki: {},
  ApproveWikiProposal: { proposalId: Schema.String },
  DiscardWikiProposal: { proposalId: Schema.String },
});
export type ContextAgentProjectKnowledgeJobCommand =
  typeof ContextAgentProjectKnowledgeJobCommand.Type;

export const ContextAgentReadProjectKnowledgeJobsInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  projectId: Schema.String,
});
export type ContextAgentReadProjectKnowledgeJobsInput =
  typeof ContextAgentReadProjectKnowledgeJobsInput.Type;

export const ContextAgentRunProjectKnowledgeJobInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  projectId: Schema.String,
  command: ContextAgentProjectKnowledgeJobCommand,
});
export type ContextAgentRunProjectKnowledgeJobInput =
  typeof ContextAgentRunProjectKnowledgeJobInput.Type;

/**
 * What the user changes in a project's vocabulary. `replaces` is the term's name before the change,
 * and `asRead` the whole term as the user saw it: the app refuses a change to a term that is
 * another by now.
 */
export const ContextAgentProjectVocabularyCommand = Schema.TaggedUnion({
  Put: {
    ...ContextAgentProjectVocabularyEntry.fields,
    replaces: Schema.optionalKey(Schema.String),
    asRead: Schema.optionalKey(ContextAgentProjectVocabularyEntry),
  },
  Remove: {
    term: Schema.String,
    asRead: Schema.optionalKey(ContextAgentProjectVocabularyEntry),
  },
});
export type ContextAgentProjectVocabularyCommand = typeof ContextAgentProjectVocabularyCommand.Type;

export const ContextAgentEditProjectVocabularyInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  projectId: Schema.String,
  command: ContextAgentProjectVocabularyCommand,
});
export type ContextAgentEditProjectVocabularyInput =
  typeof ContextAgentEditProjectVocabularyInput.Type;

/** The vocabulary as it is after the change. */
export const ContextAgentEditProjectVocabularyResult = Schema.Struct({
  vocabulary: Schema.Array(ContextAgentProjectVocabularyEntry),
}).pipe(Schema.encodeKeys({ vocabulary: "glossary" }));
export type ContextAgentEditProjectVocabularyResult =
  typeof ContextAgentEditProjectVocabularyResult.Type;

export const ContextAgentMemoryExcerpt = Schema.Struct({
  id: Schema.String,
  kind: ContextAgentMemoryNodeKind,
  projectId: Schema.String,
  sessionId: Schema.NullOr(Schema.String),
  recordedAt: Schema.String,
  text: Schema.String,
  nextOffset: Schema.NullOr(Schema.Int),
  length: Schema.Int,
});
export type ContextAgentMemoryExcerpt = typeof ContextAgentMemoryExcerpt.Type;

export const ContextAgentMemoryTraceNode = Schema.Struct({
  id: Schema.String,
  kind: ContextAgentMemoryNodeKind,
  projectId: Schema.String,
  createdAt: Schema.String,
  snippet: Schema.String,
});
export type ContextAgentMemoryTraceNode = typeof ContextAgentMemoryTraceNode.Type;

export const ContextAgentMemoryEvidenceData = Schema.Struct({
  nodeId: Schema.String,
  kind: ContextAgentMemoryNodeKind,
  createdAt: Schema.String,
  projectId: Schema.String,
  sessionId: Schema.NullOr(Schema.String),
  text: Schema.String,
  offset: Schema.Int,
  endOffset: Schema.Int,
  totalChars: Schema.Int,
  hasMore: Schema.Boolean,
  nextOffset: Schema.NullOr(Schema.Int),
  assessment: Schema.Literals([
    "untraced",
    "recorded_change",
    "context_changed",
    "unresolved",
    "no_recorded_change",
  ]),
  hasUnconfirmedChanges: Schema.Boolean,
  provenanceScopeLimited: Schema.Boolean,
  provenance: Schema.Array(ContextAgentMemoryExcerpt),
  changes: Schema.Array(
    Schema.Struct({
      source: ContextAgentMemoryExcerpt,
      targetId: Schema.String,
      relation: Schema.Literals(["corrects", "retracts"]),
      status: Schema.Literals(["applied", "unconfirmed"]),
    }),
  ),
  trace: Schema.Struct({
    chain: Schema.Array(ContextAgentMemoryTraceNode),
    challengedBy: Schema.Array(
      Schema.Struct({
        ...ContextAgentMemoryTraceNode.fields,
        relation: Schema.Literals(["corrects", "retracts"]),
        target: Schema.String,
        reason: Schema.NullOr(Schema.String),
      }),
    ),
    unconfirmed: Schema.Array(
      Schema.Struct({
        ...ContextAgentMemoryTraceNode.fields,
        possibleRelation: Schema.Literals(["corrects", "retracts"]),
        target: Schema.String,
        reason: Schema.NullOr(Schema.String),
      }),
    ),
  }),
});
export type ContextAgentMemoryEvidenceData = typeof ContextAgentMemoryEvidenceData.Type;

export const ContextAgentMemoryEvidenceResult = Schema.TaggedUnion({
  Available: { detail: ContextAgentMemoryEvidenceData },
  NotFound: {},
  Unsupported: {},
});
export type ContextAgentMemoryEvidenceResult = typeof ContextAgentMemoryEvidenceResult.Type;

export const ContextAgentReadMemoryEvidenceInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  projectId: Schema.String,
  nodeId: Schema.String,
  offset: Schema.optionalKey(Schema.Int),
  crossProject: Schema.optionalKey(Schema.Boolean),
});
export type ContextAgentReadMemoryEvidenceInput = typeof ContextAgentReadMemoryEvidenceInput.Type;

export const ContextAgentAnswerProjectQuestionInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  sessionId: Schema.String,
  questionId: Schema.String,
  choiceId: Schema.String,
  note: Schema.optionalKey(Schema.String),
});
export type ContextAgentAnswerProjectQuestionInput =
  typeof ContextAgentAnswerProjectQuestionInput.Type;

export const ContextAgentAnswerProjectQuestionResult = Schema.Struct({
  resolution: ContextAgentQuestionResolution,
  reconcilingCardIds: Schema.Array(Schema.String),
  suggestedGoal: Schema.NullOr(ContextAgentQuestionSuggestedGoal),
});
export type ContextAgentAnswerProjectQuestionResult =
  typeof ContextAgentAnswerProjectQuestionResult.Type;
