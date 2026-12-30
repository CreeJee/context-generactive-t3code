/**
 * context-agent's ACP-runtime-free constants, capabilities, and pure helpers,
 * kept separate from `acpSupport.ts` so the driver and status probes do not
 * pull `AcpSessionRuntime` or `effect-acp` in at server startup.
 *
 * @module provider-context-agent/server/constants
 */
import type { McpServerName } from "@t3tools/contracts/agentTools";
import type { ProviderOptionDescriptor } from "@t3tools/contracts/model";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { ServerProviderSlashCommand } from "@t3tools/contracts/server";
import { AcpProviderCapabilities } from "@t3tools/provider-acp/server/capabilities";
import type { ContextAgentSettings } from "../settings.ts";

export const CONTEXT_AGENT_DRIVER_KIND = ProviderDriverKind.make("contextAgent");
/** The engine takes a new model or permission mode for a conversation at any time. */
export const ContextAgentProviderCapabilitiesV2 = {
  ...AcpProviderCapabilities,
  sessions: {
    ...AcpProviderCapabilities.sessions,
    supportsModelSwitchInSession: true,
    // The engine changes a conversation's permission mode in place (`session/set_mode`).
    supportsRuntimeModeSwitchInSession: true,
  },
  // A subagent the engine's run starts shows as a child thread of its own.
  subagents: {
    ...AcpProviderCapabilities.subagents,
    supportsSubagents: true,
    emitsSubagentLifecycle: true,
  },
  // The engine's Plan, while it waits for approval, is sent as a plan document.
  planning: { ...AcpProviderCapabilities.planning, emitsProposedPlan: true },
};
/** The server's name in T3's settings; agents see its tools as `mcp__context-agent__…`. */
export const ENGINE_MCP_SERVER_NAME: McpServerName = "context-agent";
/** T3's slug for the model the context-agent engine itself has selected. */
export const CONTEXT_AGENT_DEFAULT_MODEL_SLUG = "default";
export const CONTEXT_AGENT_EFFORT_CONFIG_ID = "effort";
const CONTEXT_AGENT_EFFORT_LABELS: Readonly<Record<string, string>> = {
  default: "Default",
  auto: "Auto",
  none: "None",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
  max: "Max",
};

/** The effort choices of one model: the efforts the app lists for it, its own default marked. */
export const contextAgentEffortDescriptor = (
  efforts: ReadonlyArray<string>,
  defaultEffort: string | undefined,
): ProviderOptionDescriptor => ({
  id: CONTEXT_AGENT_EFFORT_CONFIG_ID,
  label: "Effort",
  type: "select",
  options: efforts.map((id) => ({
    id,
    label: CONTEXT_AGENT_EFFORT_LABELS[id] ?? id,
    ...(id === defaultEffort ? { isDefault: true } : {}),
  })),
});

/** The engine has a permission mode for each of T3's runtime modes. */
export const CONTEXT_AGENT_SUPPORTED_RUNTIME_MODES = [
  "approval-required",
  "auto-accept-edits",
  "auto",
  "full-access",
] as const satisfies ReadonlyArray<RuntimeMode>;

/** The engine's permission modes, which the bridge advertises as ACP session modes. */
export type ContextAgentPermissionMode = "supervised" | "ask" | "auto" | "full";

const CONTEXT_AGENT_MODE_FOR_RUNTIME_MODE = {
  "approval-required": "supervised",
  "auto-accept-edits": "ask",
  auto: "auto",
  "full-access": "full",
} as const satisfies Record<RuntimeMode, ContextAgentPermissionMode>;

/**
 * The engine mode a thread's policy runs on. An explicit approval or sandbox policy runs
 * `supervised`, so it never starts a mode that writes what the policy meant to confine.
 */
export function contextAgentModeForPolicy(policy: {
  readonly runtimeMode: RuntimeMode;
  readonly approvalPolicy?: unknown;
  readonly sandboxPolicy?: unknown;
}): ContextAgentPermissionMode {
  return policy.approvalPolicy !== undefined || policy.sandboxPolicy !== undefined
    ? "supervised"
    : CONTEXT_AGENT_MODE_FOR_RUNTIME_MODE[policy.runtimeMode];
}

/**
 * The composer commands the engine's bridge acts on. `/goal` starts, pauses, resumes and clears
 * the conversation's Goal; `/execute` approves its Plan; `/chat` leaves Goal mode; `/compact`
 * shrinks what the model reads, and T3 offers it as its own compaction; `/board` shows and edits
 * the board without a model; `/image` makes an image, asking before the paid run.
 */
export const CONTEXT_AGENT_SLASH_COMMANDS = [
  {
    name: "goal",
    description: "Work toward a goal with a Plan and a board of Goal tasks",
    input: { hint: "Objective, or pause, resume, clear" },
  },
  { name: "execute", description: "Approve the Plan and start the board" },
  { name: "chat", description: "Leave Goal mode" },
  {
    name: "compact",
    description: "Shrink what the model reads of the conversation. Memory is kept",
  },
  {
    name: "board",
    description: "Show the Goal board and edit its Goal tasks and decisions. Calls no model",
    input: { hint: "show, add, edit, move, suspend, approve, answer… (alone: every action)" },
  },
  {
    name: "image",
    description: "Make an image from a description. Paid; asks before it runs",
    input: { hint: "What the image shows" },
  },
] as const satisfies ReadonlyArray<ServerProviderSlashCommand>;

/** The engine's executable name, on PATH and in its release archives. */
export const CONTEXT_AGENT_COMMAND = "context-agent";

/** The engine's command: the configured one, or `context-agent` on PATH. */
export const contextAgentCommand = (settings: Pick<ContextAgentSettings, "command">): string =>
  settings.command.trim() || CONTEXT_AGENT_COMMAND;

/**
 * The bridge's arguments. `acp` talks to the app on 127.0.0.1 at its `--port`, 5173 without one,
 * so it gets the port of the app the session's preflight found or started.
 */
export const contextAgentAcpArgs = (engineUrl: string): ReadonlyArray<string> => {
  const trimmed = engineUrl.trim();
  const url = URL.canParse(trimmed) ? new URL(trimmed) : undefined;
  if (url === undefined || (url.protocol !== "http:" && url.protocol !== "https:")) {
    return ["acp"];
  }
  return ["acp", "--port", url.port || (url.protocol === "https:" ? "443" : "80")];
};
