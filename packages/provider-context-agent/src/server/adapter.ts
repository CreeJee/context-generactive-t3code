/**
 * context-agent's orchestration adapter: the engine runs `context-agent acp`
 * on stdio through the shared ACP runtime, while the app's own HTTP API keeps
 * the model list and applies the thread's model selection per session.
 *
 * @module provider-context-agent/server/adapter
 */
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveSelfInvocation, type SelfInvocation } from "@t3tools/shared/nodeRuntime";
import { getModelSelectionStringOptionValue } from "@t3tools/shared/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { type ContextAgentSettings } from "../settings.ts";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as EffectAcpErrors from "effect-acp/errors";
import * as HttpClient from "effect/http/HttpClient";

import type * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import type * as ProviderHost from "@t3tools/provider-core/server/ProviderHost";
import type * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as ProviderContinuationRequests from "@t3tools/provider-core/server/ProviderContinuationRequests";
import * as ProviderEventLoggers from "@t3tools/provider-core/server/ProviderEventLoggers";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import {
  ProviderAdapterDriverCreateError,
  type ProviderAdapterDriver,
  type ProviderAdapterDriverCreateInput,
} from "@t3tools/provider-core/server/adapterDriver";
import { makeAcpNativeLoggerFactory } from "@t3tools/provider-acp/server/nativeLogging";
import { makeAcpAdapter, type AcpAdapterFlavor } from "@t3tools/provider-acp/server/adapter";

import {
  CONTEXT_AGENT_AGENTS_NOTIFICATION,
  CONTEXT_AGENT_CLIENT_CAPABILITIES_META,
  CONTEXT_AGENT_DEFAULT_MODEL_SLUG,
  CONTEXT_AGENT_DRIVER_KIND,
  CONTEXT_AGENT_EFFORT_CONFIG_ID,
  ContextAgentProviderCapabilitiesV2,
  contextAgentApprovalOptions,
  contextAgentCompactionUsage,
  contextAgentForkFromTurn,
  contextAgentModeForPolicy,
  contextAgentReportedGoal,
  contextAgentSteersWithPrompt,
  CONTEXT_AGENT_WORK_NOTIFICATION,
  ContextAgentAgents,
  contextAgentCommand,
  ContextAgentWork,
  makeContextAgentAcpRuntime,
} from "./acpSupport.ts";
import { withCommandAnswer } from "./commandAnswers.ts";
import type { ContextAgentAppUnavailableError } from "./engineApp.ts";
import { contextAgentPromptFailure } from "./promptFailure.ts";
import {
  postContextAgentSessionClosed,
  postContextAgentSessionModel,
  postContextAgentSessionTitle,
  type ContextAgentEngineCatalog,
  type ContextAgentExecutableMissingError,
  type ContextAgentSessionModel,
} from "./status.ts";
import { readSubagentThread, subagentIdOf, subagentUpdateOfCall } from "./subagentThreads.ts";

export { CONTEXT_AGENT_DRIVER_KIND } from "./acpSupport.ts";

export interface ContextAgentAdapterV2Options {
  readonly instanceId: Parameters<typeof makeAcpAdapter>[0]["instanceId"];
  readonly settings: ContextAgentSettings;
  readonly environment: NodeJS.ProcessEnv;
  readonly selfInvocation: SelfInvocation;
  /** The engine's catalog, as the status probe last saw it, keyed by T3 slug. */
  readonly engineCatalog: () => Effect.Effect<ContextAgentEngineCatalog>;
  readonly httpClient: HttpClient.HttpClient;
  /** Ends once the pinned engine is on disk: after an update it is still being downloaded. */
  readonly engineInstalled: Effect.Effect<void, ContextAgentAppUnavailableError>;
  /** Finds the engine's executable with the environment the bridge spawns with. */
  readonly findExecutable: Effect.Effect<string, ContextAgentExecutableMissingError>;
  /** The app's URL: the running app's, or one this server starts. */
  readonly appUrl: Effect.Effect<string, ContextAgentAppUnavailableError>;
  /** Adds managed secret environment variables before spawning the bridge. */
  readonly prepareEnvironment?: (
    environment: NodeJS.ProcessEnv,
  ) => Effect.Effect<NodeJS.ProcessEnv, ContextAgentAppUnavailableError>;
  /** Shows what the engine does between turns: the board calling the planner, a wake. */
  readonly continuationRequests?: Parameters<typeof makeAcpAdapter>[0]["continuationRequests"];
  readonly nativeLogging?: Parameters<typeof makeAcpAdapter>[0]["nativeLogging"];
}

const postModelSelection = Effect.fn("contextAgent.postModelSelection")(function* (
  options: ContextAgentAdapterV2Options,
  sessionId: string,
  selection: ContextAgentSessionModel,
): Effect.fn.Return<void, EffectAcpErrors.AcpError> {
  yield* options.appUrl.pipe(
    Effect.flatMap((appUrl) =>
      postContextAgentSessionModel(options.httpClient, appUrl, sessionId, selection),
    ),
    Effect.mapError(
      (cause) =>
        new EffectAcpErrors.AcpRequestError({
          code: -32603,
          errorMessage: "The context-agent app did not accept the model selection.",
          cause,
        }),
    ),
  );
});

/**
 * The engine selection a thread's model stands for. A slug the engine does not list (and
 * "default") is none, so the session follows the model the app itself has selected.
 */
export const engineSelectionFor = Effect.fn("contextAgent.engineSelectionFor")(function* (
  options: Pick<ContextAgentAdapterV2Options, "engineCatalog">,
  modelSelection: ModelSelection,
) {
  const requested = modelSelection.model.trim();
  const isDefault = requested.length === 0 || requested === CONTEXT_AGENT_DEFAULT_MODEL_SLUG;
  const entry = isDefault ? undefined : (yield* options.engineCatalog()).get(requested);
  if (entry === undefined) return null;
  const requestedEffort = getModelSelectionStringOptionValue(
    modelSelection,
    CONTEXT_AGENT_EFFORT_CONFIG_ID,
  );
  // The app refuses a selection without an effort, and one the model does not list.
  const effort =
    requestedEffort !== undefined && entry.supportedReasoningEfforts.includes(requestedEffort)
      ? requestedEffort
      : (entry.defaultReasoningEffort ?? entry.supportedReasoningEfforts[0]);
  return effort === undefined
    ? null
    : {
        provider: entry.provider,
        model: entry.model,
        reasoningEffort: effort,
        ...(entry.account === undefined ? {} : { account: entry.account }),
      };
});

/** Posts the thread's model selection to the engine session, when it changes after the start. */
const applyContextAgentModelSelection = Effect.fn("applyContextAgentModelSelection")(function* (
  options: ContextAgentAdapterV2Options,
  sessionId: string,
  modelSelection: ModelSelection,
): Effect.fn.Return<string | undefined, EffectAcpErrors.AcpError> {
  const model = yield* engineSelectionFor(options, modelSelection);
  yield* postModelSelection(options, sessionId, { model });
  return model?.model;
});

/**
 * Waits for the pinned engine's download, then finds the engine's executable and the app (starting
 * it when none runs) before the bridge is spawned, and gives the app's URL for the bridge. Without
 * its executable the spawn fails, and without the app the bridge exits; neither says so in words T3
 * can show.
 */
export const preflightContextAgentSession = (
  options: Pick<
    ContextAgentAdapterV2Options,
    "engineInstalled" | "findExecutable" | "appUrl" | "settings"
  >,
): Effect.Effect<string, EffectAcpErrors.AcpSpawnError> =>
  options.engineInstalled.pipe(
    Effect.andThen(options.findExecutable),
    Effect.andThen(options.appUrl),
    Effect.mapError(
      (cause) =>
        new EffectAcpErrors.AcpSpawnError({
          command: contextAgentCommand(options.settings),
          cause,
        }),
    ),
  );

export function makeContextAgentAcpAdapterFlavor(
  options: ContextAgentAdapterV2Options,
): AcpAdapterFlavor {
  /** The call whose child thread shows an agent at work now, by the engine's id for the agent. */
  const callsByAgentId = new Map<string, string>();
  return {
    driver: CONTEXT_AGENT_DRIVER_KIND,
    runtimeHarness: "context-agent",
    capabilities: ContextAgentProviderCapabilitiesV2,
    // The engine creates the conversation with its model and mode in one step, so a model it
    // cannot run fails `session/new` and leaves no empty conversation behind.
    makeRuntime: ({
      runtimePolicy,
      modelSelection,
      processEnvironment,
      disabledSkills,
      ...input
    }) => {
      const baseEnvironment: NodeJS.ProcessEnv = { ...options.environment, ...processEnvironment };
      const environmentEffect =
        options.prepareEnvironment === undefined
          ? Effect.succeed(baseEnvironment)
          : options.prepareEnvironment(baseEnvironment).pipe(
              Effect.mapError(
                (cause) =>
                  new EffectAcpErrors.AcpSpawnError({
                    command: contextAgentCommand(options.settings),
                    cause,
                  }),
              ),
            );
      return Effect.all({
        appUrl: preflightContextAgentSession(options),
        model: engineSelectionFor(options, modelSelection),
        runtimeEnvironment: environmentEffect,
      }).pipe(
        Effect.flatMap(({ appUrl, model, runtimeEnvironment }) =>
          makeContextAgentAcpRuntime({
            ...input,
            // The engine leaves the skills turned off in T3 out of the conversation's runs.
            sessionMeta: () => ({
              "context-agent": {
                permissionMode: contextAgentModeForPolicy(runtimePolicy),
                ...(model === null ? {} : { model }),
                ...(disabledSkills === undefined ? {} : { disabledSkills }),
              },
            }),
            contextAgentSettings: options.settings,
            appUrl,
            environment: runtimeEnvironment,
          }),
        ),
      );
    },
    promptFailure: contextAgentPromptFailure,
    // The engine applies the thread's mode itself; T3 sends it as the ACP session mode.
    lockSessionModeToPolicy: true,
    sessionModeForPolicy: contextAgentModeForPolicy,
    // Under its mode the engine asks only about calls a person should answer, so T3 never
    // answers one by policy.
    permissionDisposition: () => "ask",
    // The card offers the bridge's choices by its names, as a paid image or a kept consent needs.
    approvalOptions: contextAgentApprovalOptions,
    // The bridge advertises `/compact` and compacts the conversation on it, so T3's own
    // compaction sends that command.
    compactViaAdvertisedCommand: true,
    // `grep` that finds nothing exits 1 and did not fail.
    normalizeToolCall: withCommandAnswer,
    // The engine's Goal outlives the prompt that set it; the bridge reports how it stands.
    supportsNativeGoals: Effect.succeed(true),
    readGoal: contextAgentReportedGoal,
    readCompactionUsage: contextAgentCompactionUsage,
    // An archived or deleted thread stops the engine's Goal and archives its conversation. The
    // session closes either way; the server's ThreadClosedReactor tries a failed close again.
    onThreadClosed: ({ sessionId }) =>
      options.appUrl.pipe(
        Effect.flatMap((appUrl) =>
          postContextAgentSessionClosed(options.httpClient, appUrl, sessionId),
        ),
        Effect.mapError(
          (cause) =>
            new EffectAcpErrors.AcpRequestError({
              code: -32603,
              errorMessage:
                "The context-agent app did not stop the conversation's Goal and archive the conversation.",
              cause,
            }),
        ),
      ),
    // A thread renamed in T3 renames the engine's conversation, which its own pages show.
    applyThreadTitle: ({ sessionId, title }) =>
      options.appUrl.pipe(
        Effect.flatMap((appUrl) =>
          postContextAgentSessionTitle(options.httpClient, appUrl, sessionId, title),
        ),
        Effect.mapError(
          (cause) =>
            new EffectAcpErrors.AcpRequestError({
              code: -32603,
              errorMessage: "The context-agent app did not accept the title.",
              cause,
            }),
        ),
      ),
    // The engine starts runs by itself (the board calls the planner, a notification wakes the
    // conversation) and the bridge sends them outside a prompt; each shows as a turn of its own.
    enablePostSettleContinuation: true,
    // Such a run can stop for an approval. T3 says it answers one outside a prompt, so the bridge
    // asks it; one that arrives before the continuation turn starts waits for that turn.
    clientCapabilitiesMeta: CONTEXT_AGENT_CLIENT_CAPABILITIES_META,
    wakeOnDetachedRequest: true,
    // A message sent while a turn runs goes into the engine's running run.
    steersWithPrompt: contextAgentSteersWithPrompt,
    // A thread forks at a turn into a new engine conversation with the messages through it.
    forkFromTurn: contextAgentForkFromTurn,
    // The bridge says when a run it relays outside a prompt begins and ends, so the
    // continuation turn that shows the run ends with it, and which agents are at work, which the
    // thread shows as its background agents.
    registerExtensions: (context) =>
      Effect.andThen(
        context.runtime.handleExtNotification(
          CONTEXT_AGENT_WORK_NOTIFICATION,
          ContextAgentWork,
          context.reportForegroundWork,
        ),
        context.runtime.handleExtNotification(
          CONTEXT_AGENT_AGENTS_NOTIFICATION,
          ContextAgentAgents,
          (notice) =>
            context.reportAgentsAtWork({
              sessionId: notice.sessionId,
              agents: notice.agents.map((agent) => ({
                // An agent with a child thread goes by that thread's call, so it counts once.
                taskId: callsByAgentId.get(agent.id) ?? agent.id,
                description: agent.title,
              })),
            }),
        ),
      ),
    // A subagent the turn gives work shows as a child thread, read from the app; card agents stay
    // in the board's panel, which the board starts without a tool call of the conversation.
    extractSubagentUpdate: (tool) => {
      const update = subagentUpdateOfCall(tool);
      const agentId = update?.childSessionId == null ? null : subagentIdOf(update.childSessionId);
      if (agentId !== null) callsByAgentId.set(agentId, tool.toolCallId);
      return update;
    },
    readSubagentTranscript: ({ sessionId, childSessionId, launch }) =>
      readSubagentThread(options, { sessionId, childSessionId, prompt: launch.prompt }),
    applyModelSelection: ({ startResult, modelSelection }) =>
      applyContextAgentModelSelection(options, startResult.sessionId, modelSelection),
    // The effort goes to the app with the model, so the ACP option loop leaves it alone.
    ownedModelOptionIds: [CONTEXT_AGENT_EFFORT_CONFIG_ID],
    // The app takes a conversation's model over HTTP, so a thread switches models in session
    // although the bridge advertises no ACP model option.
    switchesModelItself: true,
  };
}

export const makeContextAgentAdapterV2 = Effect.fn("makeContextAgentAdapterV2")(function* (
  options: ContextAgentAdapterV2Options,
) {
  return yield* makeAcpAdapter({
    instanceId: options.instanceId,
    flavor: makeContextAgentAcpAdapterFlavor(options),
    selfInvocation: options.selfInvocation,
    ...(options.continuationRequests === undefined
      ? {}
      : { continuationRequests: options.continuationRequests }),
    ...(options.nativeLogging === undefined ? {} : { nativeLogging: options.nativeLogging }),
  });
});

export type ContextAgentAdapterV2DriverEnv =
  | ChildProcessSpawner.ChildProcessSpawner
  | SecureRandom.SecureRandom
  | FileSystem.FileSystem
  | IdAllocator.IdAllocatorV2
  | Path.Path
  | McpProviderSessions.McpProviderSessions
  | ProviderEventLoggers.ProviderEventLoggers
  | ProviderHost.ProviderHost;

export const makeContextAgentAdapterV2Driver = (options: {
  readonly settings: ContextAgentSettings;
  readonly httpClient: HttpClient.HttpClient;
  readonly engineCatalog: () => Effect.Effect<ContextAgentEngineCatalog>;
  readonly engineInstalled: Effect.Effect<void, ContextAgentAppUnavailableError>;
  readonly findExecutable: Effect.Effect<string, ContextAgentExecutableMissingError>;
  readonly appUrl: Effect.Effect<string, ContextAgentAppUnavailableError>;
  readonly prepareEnvironment?: (
    environment: NodeJS.ProcessEnv,
  ) => Effect.Effect<NodeJS.ProcessEnv, ContextAgentAppUnavailableError>;
}): ProviderAdapterDriver<ContextAgentSettings, ContextAgentAdapterV2DriverEnv> => ({
  create: Effect.fn("ContextAgentAdapterV2Driver.create")(
    function* (input: ProviderAdapterDriverCreateInput<ContextAgentSettings>) {
      const hostEnvironment = yield* HostProcess.Environment;
      const selfInvocation = yield* resolveSelfInvocation();
      const providerEventLoggers = yield* ProviderEventLoggers.ProviderEventLoggers;
      const makeNativeLogger = yield* makeAcpNativeLoggerFactory();
      return yield* makeContextAgentAdapterV2({
        instanceId: input.instanceId,
        settings: { ...input.config, enabled: input.enabled },
        environment: yield* mergeProviderInstanceEnvironment(input.environment, hostEnvironment),
        selfInvocation,
        httpClient: options.httpClient,
        engineCatalog: options.engineCatalog,
        engineInstalled: options.engineInstalled,
        findExecutable: options.findExecutable,
        appUrl: options.appUrl,
        ...(options.prepareEnvironment === undefined
          ? {}
          : { prepareEnvironment: options.prepareEnvironment }),
        continuationRequests: yield* ProviderContinuationRequests.ProviderContinuationRequests,
        nativeLogging: (threadId) =>
          makeNativeLogger({
            nativeEventLogger: providerEventLoggers.native,
            provider: CONTEXT_AGENT_DRIVER_KIND,
            threadId,
          }),
      });
    },
    (effect, input) =>
      effect.pipe(
        Effect.mapError(
          (cause) =>
            new ProviderAdapterDriverCreateError({
              driver: CONTEXT_AGENT_DRIVER_KIND,
              instanceId: input.instanceId,
              detail: "Failed to create the context-agent ACP adapter.",
              cause,
            }),
        ),
      ),
  ),
});
