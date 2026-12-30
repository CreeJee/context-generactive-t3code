/**
 * context-agent's ACP support: the engine's `context-agent acp` bridge runs on
 * stdio through the shared ACP runtime.
 *
 * @module provider-context-agent/server/acpSupport
 */
import { OrchestrationV2ProviderGoal } from "@t3tools/contracts/orchestrationV2";
import { PositiveInt } from "@t3tools/contracts/baseSchemas";
import type {
  ProviderApprovalDecision,
  ProviderApprovalOption,
} from "@t3tools/contracts/providerPolicy";
import type { ThreadTokenUsageSnapshot } from "@t3tools/contracts/providerRuntime";
import type { ContextAgentSettings } from "../settings.ts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import type * as EffectAcpErrors from "effect-acp/errors";
import type * as EffectAcpSchema from "effect-acp/compat";

import * as AcpSessionRuntime from "@t3tools/provider-acp/server/AcpSessionRuntime";

import { ENGINE_MCP_SERVER_NAME, contextAgentAcpArgs, contextAgentCommand } from "./constants.ts";

export * from "./constants.ts";

/** T3's answer for each kind of choice the bridge offers; it offers no `reject_always`. */
const CONTEXT_AGENT_DECISIONS = [
  ["allow_once", "accept"],
  ["allow_always", "acceptForSession"],
  ["reject_once", "decline"],
] as const satisfies ReadonlyArray<
  readonly [EffectAcpSchema.PermissionOption["kind"], ProviderApprovalDecision]
>;

/**
 * The bridge's choices, by the names it gave them: "Make" for a paid image, "Always allow" for a
 * consent the engine keeps in its settings. T3's own "Always allow this session" would name a
 * grant the engine does not keep, so it is offered only when the bridge offers `allow_always`.
 */
export function contextAgentApprovalOptions(
  request: EffectAcpSchema.RequestPermissionRequest,
): ReadonlyArray<ProviderApprovalOption> {
  return CONTEXT_AGENT_DECISIONS.flatMap(([kind, decision]) => {
    // T3 answers with the first option of the kind (`selectPermissionOptionId`), so it names it.
    const option = request.options.find((candidate) => candidate.kind === kind);
    const label = option?.name.trim() ?? "";
    return option === undefined || label.length === 0 || option.optionId.trim().length === 0
      ? []
      : [{ decision, label }];
  });
}

const ReportedGoal = Schema.Struct({
  "context-agent": Schema.Struct({
    goal: Schema.NullOr(
      Schema.Struct({
        objective: OrchestrationV2ProviderGoal.fields.objective,
        status: OrchestrationV2ProviderGoal.fields.status,
      }),
    ),
  }),
});
const decodeReportedGoal = Schema.decodeUnknownOption(ReportedGoal);

/**
 * The Goal the engine reports for a session. It rides on a session info update, under
 * `_meta["context-agent"].goal`: ACP has no update of its own for a goal.
 */
export function contextAgentReportedGoal(
  notification: EffectAcpSchema.SessionNotification,
): OrchestrationV2ProviderGoal | null | undefined {
  if (notification.update.sessionUpdate !== "session_info_update") return undefined;
  const reported = decodeReportedGoal(notification.update._meta);
  return Option.isSome(reported) ? reported.value["context-agent"].goal : undefined;
}

const decodeCompactionUsage = Schema.decodeUnknownOption(
  Schema.Struct({
    "context-agent": Schema.Struct({
      autoCompactThreshold: Schema.optional(PositiveInt),
      promptCacheExpiresAt: Schema.optional(Schema.String),
    }),
  }),
);

/**
 * The input size past which the engine compacts a conversation, which its context meter marks, and
 * when the provider drops the latest request from its cache, which idle compaction goes by.
 */
export function contextAgentCompactionUsage(
  notification: EffectAcpSchema.SessionNotification,
): Pick<ThreadTokenUsageSnapshot, "autoCompactThreshold" | "promptCacheExpiresAt"> {
  if (notification.update.sessionUpdate !== "usage_update") return {};
  const reported = decodeCompactionUsage(notification.update._meta);
  return Option.isSome(reported) ? reported.value["context-agent"] : {};
}

const BridgeSteering = Schema.Struct({
  "context-agent": Schema.Struct({ steersWithPrompt: Schema.Literal(true) }),
});
const decodeBridgeSteering = Schema.decodeUnknownOption(BridgeSteering);

/**
 * Whether the bridge steers a running turn with another `session/prompt`: the app puts the new
 * message into the running run. The bridge says so at initialize, under
 * `agentCapabilities._meta["context-agent"].steersWithPrompt`; an older bridge refuses such a
 * prompt instead.
 */
export const contextAgentSteersWithPrompt = (
  initializeResult: EffectAcpSchema.InitializeResponse,
): boolean => Option.isSome(decodeBridgeSteering(initializeResult.agentCapabilities?._meta));

const BridgeForksFromTurn = Schema.Struct({
  "context-agent": Schema.Struct({ forksFromTurn: Schema.Literal(true) }),
});
const decodeBridgeForksFromTurn = Schema.decodeUnknownOption(BridgeForksFromTurn);
const BridgeUserMessage = Schema.Struct({
  "context-agent": Schema.Struct({ userMessageId: Schema.String }),
});
const decodeBridgeUserMessage = Schema.decodeUnknownOption(BridgeUserMessage);

/**
 * The bridge names each prompt's stored message on a session info update
 * (`_meta["context-agent"].userMessageId`); `session/fork` through that id copies the conversation
 * through the run that answered it. Advertised under `sessionCapabilities.fork._meta`.
 */
export const contextAgentForkFromTurn = {
  supported: (initializeResult: EffectAcpSchema.InitializeResponse): boolean =>
    Option.isSome(
      decodeBridgeForksFromTurn(
        initializeResult.agentCapabilities?.sessionCapabilities?.fork?._meta,
      ),
    ),
  nativeTurnId: (notification: EffectAcpSchema.SessionNotification): string | undefined =>
    notification.update.sessionUpdate === "session_info_update"
      ? Option.getOrUndefined(
          Option.map(
            decodeBridgeUserMessage(notification.update._meta),
            (named) => named["context-agent"].userMessageId,
          ),
        )
      : undefined,
  forkMeta: (messageId: string) => ({ "context-agent": { throughMessageId: messageId } }),
};

/**
 * The bridge's report that a run the engine started by itself, which it relays outside a prompt,
 * began (`running`) or ended (`idle`). Such a run shows as a continuation turn that no prompt
 * answer ends; its `idle` does, with the error of a run that failed.
 */
export const CONTEXT_AGENT_WORK_NOTIFICATION = "_context-agent/work";
export const ContextAgentWork = Schema.Struct({
  sessionId: Schema.String,
  state: Schema.Literals(["running", "idle"]),
  error: Schema.optionalKey(
    Schema.Struct({
      code: Schema.Int,
      message: Schema.String,
      data: Schema.optionalKey(Schema.Json),
    }),
  ),
});

/**
 * The bridge's list of the agents at work in a conversation (Goal task agents and the agents a chat
 * started), sent whole each time it changes; an empty list means none is left.
 */
export const CONTEXT_AGENT_AGENTS_NOTIFICATION = "_context-agent/agents";
export const ContextAgentAgents = Schema.Struct({
  sessionId: Schema.String,
  agents: Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.String })),
});

/**
 * What T3 tells the bridge at initialize: it answers `session/request_permission` while no prompt
 * is open (Zed does not, so it is never asked then), and `t3-code` is its own MCP server, whose
 * tools the engine runs unasked outside `supervised`, as Claude does in Auto.
 */
export const CONTEXT_AGENT_CLIENT_CAPABILITIES_META = {
  "context-agent": { answersPermissionOutsidePrompt: true, ownMcpServers: ["t3-code"] },
} as const;

/** context-agent answers a cancelled prompt only when the next prompt arrives. */
export const CONTEXT_AGENT_ACP_CANCEL_BEHAVIOR = "wait-for-prompt" as const;

interface ContextAgentAcpRuntimeInput extends Omit<
  AcpSessionRuntime.AcpSessionRuntimeOptions,
  "authMethodId" | "authenticateOnAuthRequired" | "spawn" | "cancelBehavior"
> {
  readonly contextAgentSettings: Pick<ContextAgentSettings, "command">;
  /** The app the bridge works through. */
  readonly engineUrl: string;
  readonly environment?: NodeJS.ProcessEnv;
}

const withoutEngineMcp = <Options extends AcpSessionRuntime.AcpSessionActivationOptions>(
  options: Options,
): Options => {
  const filter = (servers: ReadonlyArray<EffectAcpSchema.McpServer> | undefined) =>
    servers?.filter((server) => !("name" in server && server.name === ENGINE_MCP_SERVER_NAME));
  return {
    ...options,
    ...(options.mcpServers === undefined ? {} : { mcpServers: filter(options.mcpServers) }),
    ...(options.acpMcpServers === undefined
      ? {}
      : { acpMcpServers: filter(options.acpMcpServers) }),
    ...(options.httpMcpServers === undefined
      ? {}
      : { httpMcpServers: filter(options.httpMcpServers) }),
  };
};

export const makeContextAgentAcpRuntime = Effect.fn("makeContextAgentAcpRuntime")(function* (
  input: ContextAgentAcpRuntimeInput,
): Effect.fn.Return<
  AcpSessionRuntime.AcpSessionRuntime["Service"],
  EffectAcpErrors.AcpError,
  ChildProcessSpawner.ChildProcessSpawner | Scope.Scope
> {
  const { contextAgentSettings, engineUrl, environment, ...runtimeOptions } = input;
  const context = yield* Layer.build(
    AcpSessionRuntime.layer({
      ...withoutEngineMcp(runtimeOptions),
      spawn: {
        command: contextAgentCommand(contextAgentSettings),
        args: contextAgentAcpArgs(engineUrl),
        cwd: input.cwd,
        env: { ...environment },
      },
      cancelBehavior: CONTEXT_AGENT_ACP_CANCEL_BEHAVIOR,
      // The bridge attaches HTTP MCP servers from the editor, including releases before mcpCapabilities.http.
      acceptsUnadvertisedHttpMcp: true,
      // The bridge's sign-in opens a browser for the app and waits minutes for it; T3 signs in
      // from the provider's settings instead, so a thread start says sign-in is needed at once.
      authenticateOnAuthRequired: false,
    }),
  );
  const runtime = yield* Effect.service(AcpSessionRuntime.AcpSessionRuntime).pipe(
    Effect.provide(context),
  );
  return {
    ...runtime,
    newSession: (options) => runtime.newSession(options && withoutEngineMcp(options)),
    loadSession: (sessionId, options) =>
      runtime.loadSession(sessionId, options && withoutEngineMcp(options)),
    resumeSession: (sessionId, options) =>
      runtime.resumeSession(sessionId, options && withoutEngineMcp(options)),
    forkSession: (sessionId, options, meta) =>
      runtime.forkSession(sessionId, options && withoutEngineMcp(options), meta),
  };
});
