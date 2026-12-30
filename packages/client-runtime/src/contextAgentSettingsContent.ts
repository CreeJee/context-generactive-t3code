/**
 * What web and mobile share to show the context-agent engine's own settings and its improvements.
 *
 * @module client-runtime/contextAgentSettingsContent
 */
import {
  type ContextAgentClaudeImageConsent,
  type ContextAgentGoalModelRole,
  type ContextAgentGoalSettings,
  type ContextAgentImprovementFailure,
  type ContextAgentImprovementItem,
  ContextAgentImprovementReading,
  type ContextAgentImprovementReport,
  ContextAgentImprovements,
  ContextAgentImprovementScanState,
  type ContextAgentImprovementSource,
  ContextAgentKagiSettings,
} from "@t3tools/contracts/contextAgentSettings";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type M, mSource, msg, part, plural, type Msg } from "gt-i18n";

import { errorDisplayMessage, resolveMarkedText } from "./errors/translatable.ts";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "./state/runtime.ts";

/** Why a command failed; null when it succeeded or leaving the screen cut it off. */
export const commandFailureMessage = (
  result: AtomCommandResult<unknown, unknown>,
  resolve: M = mSource,
): string | null =>
  AsyncResult.isSuccess(result) || isAtomCommandInterrupted(result)
    ? null
    : (errorDisplayMessage(squashAtomCommandFailure(result), resolve) ??
      resolve(msg("The context-agent engine did not carry out the change.")));

/** The number typed, when it is a whole number. */
export const wholeNumber = (text: string): number | null =>
  /^\d+$/.test(text.trim()) ? Number(text.trim()) : null;

export const GOAL_MODEL_ROLES: ReadonlyArray<{
  readonly role: ContextAgentGoalModelRole;
  readonly title: string | Msg;
  readonly description: string | Msg;
}> = [
  {
    role: "planner",
    title: msg("Planner model"),
    description: msg("The model of the thread that holds a Goal and writes its next Plan."),
  },
  {
    role: "goalTaskAgent",
    title: msg("Goal task agent model"),
    description: msg(
      "The model of the Goal task agent that works on one Goal task in that Goal task's worktree.",
    ),
  },
  {
    role: "verifier",
    title: msg("Verifier model"),
    description: msg(
      "The model that judges finished Goal tasks and a Goal's branch before merging, changing nothing.",
    ),
  },
];

export const concurrencyLabel = ({
  concurrency,
  effectiveConcurrency,
}: ContextAgentGoalSettings): string | Msg =>
  concurrency === null
    ? msg`Now ${{ count: effectiveConcurrency }}, this device's default: half its CPU cores, 1 to 4.`
    : msg`Now ${{ count: effectiveConcurrency }}.`;

export const CLAUDE_IMAGE_CONSENT_LABELS = {
  disabled: msg({ context: "images in Claude conversations" })`Off`,
  ask: msg("Ask each time"),
  always: msg("Always allow"),
} satisfies Record<ContextAgentClaudeImageConsent, string | Msg>;

/** Why web search cannot be turned on; null while a key is registered. */
export const kagiProblemLabel = (kagi: ContextAgentKagiSettings): string | Msg | null =>
  ContextAgentKagiSettings.match(kagi, {
    NoKey: () => msg("Register an API key below to turn it on."),
    KeychainUnavailable: () =>
      msg(
        "The context-agent engine could not read this computer's keychain, so it cannot tell whether a key is saved.",
      ),
    KeyRegistered: () => null,
  });

const IMPROVEMENT_FAILURE_LABELS = {
  storage: msg("The context-agent engine could not read the projects' history."),
  report: msg("The context-agent engine could not write or read the improvement documents."),
  embedding: msg(
    "The embedding model could not group similar corrections. Check the embedding settings under Memory search.",
  ),
  modelUnavailable: msg(
    "No model can read the items. Choose an improvement scan model above, check that its provider is signed in, and try again.",
  ),
  modelUnreachable: msg(
    "The model server did not answer, so the scan stopped. Check the connection to it and try again.",
  ),
  internal: msg("Something went wrong while scanning. Try again."),
  other: msg("The scan stopped short. Try again."),
} satisfies Record<ContextAgentImprovementFailure, string | Msg>;

const scanStateLabel = (
  state: ContextAgentImprovementScanState,
  hasPreviousResult: boolean,
): string | Msg | null =>
  ContextAgentImprovementScanState.match(state, {
    Idle: () => null,
    Running: ({ repositories, items }) =>
      repositories.total === 0
        ? msg("Gathering corrections and failures from the history…")
        : msg`Scanning: ${{ repositoriesDone: repositories.done.toLocaleString() }} of ${{ repositoriesTotal: repositories.total.toLocaleString() }} repositories, ${{ itemsDone: items.done.toLocaleString() }} of ${{ itemsTotal: items.total.toLocaleString() }} items read.`,
    Failed: ({ failure }) => IMPROVEMENT_FAILURE_LABELS[failure],
    Stopped: () =>
      hasPreviousResult
        ? msg("The scan was stopped. The previous result stays.")
        : msg("The scan was stopped."),
  });

/** Where the improvement scan stands and what the last one left. */
export const improvementsStatusText = (
  query: { readonly data: ContextAgentImprovements | null; readonly error: string | null },
  formatTime: (iso: string) => string,
  resolve: M = mSource,
): string => {
  if (query.data === null)
    return resolve(
      query.error === null
        ? msg("Reading the improvements…")
        : msg("Could not read the context-agent engine's improvements."),
    );
  return ContextAgentImprovements.match(query.data, {
    Unreadable: ({ failure }) =>
      resolve(
        failure === "other"
          ? msg("The context-agent engine could not read its improvements.")
          : IMPROVEMENT_FAILURE_LABELS[failure],
      ),
    Read: ({ state, scan }) =>
      resolveMarkedText(
        [
          scanStateLabel(state, scan !== null),
          scan === null
            ? msg("No scan has run yet.")
            : msg`These are the results of the scan at ${{ time: formatTime(scan.generatedAt) }}.`,
          scan?.reports.length === 0 ? msg("None of the open projects is a git repository.") : null,
        ].filter((line) => line !== null),
        resolve,
      ),
  });
};

export const IMPROVEMENT_SOURCE_LABELS = {
  correction: msg("Repeated correction"),
  toolFailure: msg("Repeated tool failure"),
  goalTaskFailure: msg("Board Goal task failure"),
} satisfies Record<ContextAgentImprovementSource, string | Msg>;

/** The repository's folder name. */
export const repositoryName = ({ repository }: ContextAgentImprovementReport): string =>
  repository.split(/[/\\]/u).findLast((segment) => segment !== "") ?? repository;

export const improvementItemCountLabel = ({ items }: ContextAgentImprovementReport): string | Msg =>
  msg`${plural(
    { count: items.length },
    {
      one: part`${{ count: items.length }} item`,
      other: part`${{ count: items.length }} items`,
    },
  )}`;

export const improvementRepeatLabel = ({ count }: ContextAgentImprovementItem): string | Msg =>
  msg`${plural({ count }, { one: part`${{ count }} time`, other: part`${{ count }} times` })}`;

export const improvementReadingLabel = ({ reading }: ContextAgentImprovementItem): string | Msg =>
  ContextAgentImprovementReading.match(reading, {
    Interpreted: ({ rule }) => msg`Guidance: ${{ rule }}`,
    NotInterpreted: () =>
      msg("The model could not read this item. Check its evidence in the document."),
  });

/** The prompt that makes the item's change a Goal; null when the model named no change. */
export const improvementGoalPrompt = ({ reading }: ContextAgentImprovementItem): string | null =>
  ContextAgentImprovementReading.match(reading, {
    Interpreted: ({ change }) => {
      const task = change?.trim() ?? "";
      return task === "" ? null : `/goal ${task}`;
    },
    NotInterpreted: () => null,
  });
