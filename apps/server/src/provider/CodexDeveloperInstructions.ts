import type { AgentFeedbackMode } from "@t3tools/contracts";
import type { V2TurnStartParams__AdditionalContextEntry } from "effect-codex-app-server/schema";
import { buildRuntimeInstructions } from "@t3tools/provider-core/server/runtimeInstructions";

import {
  T3_CODE_BROWSER_TOOL_INSTRUCTIONS,
  T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
  t3CodeOrchestrationSections,
} from "@t3tools/provider-core/server/orchestrationInstructions";

/** Codex silently truncates additionalContext values over 1,000 tokens, counted as UTF-8 bytes / 4. */
export const CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES = 4_000;

export interface T3CodeToolAvailability {
  readonly browser: boolean;
  readonly device: boolean;
  readonly nativeSubagents?: boolean;
  readonly homeWidgets?: boolean;
}

const normalizeAvailability = (
  availability: boolean | T3CodeToolAvailability,
): T3CodeToolAvailability =>
  typeof availability === "boolean" ? { browser: availability, device: false } : availability;

/** Instructions for unavailable tools would steer the model away from its remaining automation. */
const toolInstructions = (tools: T3CodeToolAvailability): string =>
  [
    tools.browser ? T3_CODE_BROWSER_TOOL_INSTRUCTIONS : "",
    tools.device ? T3_CODE_DEVICE_TOOL_INSTRUCTIONS : "",
  ]
    .filter(Boolean)
    .join("\n\n");

export interface CodexRuntimeInfo {
  readonly agentFeedback?: AgentFeedbackMode;
  readonly model: string;
  readonly modelName?: string | undefined;
  readonly reasoningEffort?: string | undefined;
}

/** Keep this outside collaboration mode; model-catalog mode text overrides client developer_instructions. */
export function buildCodexAdditionalContext(
  runtime: CodexRuntimeInfo,
  toolsAvailable: boolean | T3CodeToolAvailability = true,
): Record<string, V2TurnStartParams__AdditionalContextEntry> {
  const availability = normalizeAvailability(toolsAvailable);
  const tools = toolInstructions(availability);
  // Split values to fit per-entry caps; number keys because Codex emits them in key order.
  return {
    ...Object.fromEntries(
      t3CodeOrchestrationSections(availability.nativeSubagents, {
        themeRouting: true,
        widgetRouting: availability.homeWidgets === true,
      }).map((section, index) => [
        `t3_code_orchestration_${String(index + 1).padStart(2, "0")}`,
        { kind: "application" as const, value: section },
      ]),
    ),
    t3_code_runtime: {
      kind: "application",
      value: buildRuntimeInstructions({ harness: "Codex", ...runtime }),
    },
    ...(tools ? { t3_code_tools: { kind: "application", value: tools } } : {}),
  };
}

const utf8ByteLength = (text: string) => new TextEncoder().encode(text).length;

/** `text` in pieces Codex keeps whole, cut between lines, and inside a line only when it is too long. */
const codexContextPieces = (text: string): ReadonlyArray<string> => {
  const pieces: Array<string> = [];
  let piece = "";
  const add = (part: string, separator: string) => {
    const joined = piece === "" ? part : piece + separator + part;
    if (utf8ByteLength(joined) <= CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES) {
      piece = joined;
      return;
    }
    if (piece !== "") pieces.push(piece);
    piece = part;
  };
  for (const line of text.split("\n")) {
    if (utf8ByteLength(line) <= CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES) add(line, "\n");
    else Array.from(line).forEach((character, index) => add(character, index === 0 ? "\n" : ""));
  }
  return piece === "" ? pieces : [...pieces, piece];
};

/** The project's glossary, which can be longer than one entry holds. */
export const buildCodexGlossaryContext = (
  glossary: string,
): Record<string, V2TurnStartParams__AdditionalContextEntry> =>
  Object.fromEntries(
    codexContextPieces(glossary).map((value, index) => [
      `t3_code_project_glossary_${String(index + 1).padStart(2, "0")}`,
      { kind: "application" as const, value },
    ]),
  );
