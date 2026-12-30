/**
 * The context-agent app's HTTP API for one conversation's board: its subagents, its Goal, whether
 * the Goal runs as a kanban board, the Plan's cards, and what waits for a person (the cards'
 * decisions and the agents' tool calls), with the commands that answer them. Decoding is lenient,
 * so an app older or newer than this client reads as much as it can instead of failing the board.
 */
import {
  ContextAgentAssumptionRecorder,
  ContextAgentBoardAgentRole,
  type ContextAgentBoardAgentStatus,
  type ContextAgentBoardLoop,
  type ContextAgentBoardOutcome,
  type ContextAgentCardAgentMessageDelivery,
  type ContextAgentCardApproval,
  type ContextAgentCardDetails,
  type ContextAgentCardFailure,
  ContextAgentCardStatus,
  type ContextAgentCardStop,
  type ContextAgentCardStopReason,
  type ContextAgentCommand,
  ContextAgentCommandError,
  type ContextAgentDecision,
  ContextAgentDecisionChoice,
  ContextAgentDecisionKind,
  ContextAgentDecisionQuestion,
  type ContextAgentGoalMerge,
  type ContextAgentGoalMergeState,
  type ContextAgentGoalQuestions,
  ContextAgentGoalStatus,
  type ContextAgentGoalWiki,
  type ContextAgentOutcomeState,
  ContextAgentPlanStatus,
  type ContextAgentPreReleaseBriefing,
  ContextAgentQuestionOrigin,
  ContextAgentQuestionResolution,
  ContextAgentReadError,
  type ContextAgentTranscriptMessage,
  type ContextAgentToolApproval,
  type ContextAgentTranscriptTool,
  ContextAgentWikiConflict,
  type ContextAgentWikiEntryKind,
  ContextAgentWikiOverlayStatus,
  ContextAgentWikiProvenanceSource,
} from "@t3tools/contracts/contextAgentBoard";
import * as Arr from "effect/Array";
import * as Data from "effect/Data";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import { type CaseMap, engineUnion, JsonTaggedStruct, JsonTaggedUnion } from "../engineUnion.ts";
import { normalizeAppUrl, REQUEST_TIMEOUT } from "../status.ts";

/**
 * What one read of the app answered: the value, a conversation the app does not know, or nothing
 * usable (no answer, or one this client cannot read).
 */
export type EngineRead<A> = Data.TaggedEnum<{
  read: { readonly value: A };
  unknownSession: {};
  unread: {};
}>;
interface EngineReadDefinition extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: EngineRead<this["A"]>;
}
export const EngineRead = Data.taggedEnum<EngineReadDefinition>();

const unread = EngineRead.unread();
export const isRead = EngineRead.$is("read");
export const isUnknownSession = EngineRead.$is("unknownSession");

/** A subagent the board started, as the app reports it (`SubagentView.board`). */
export interface EngineBoardAgent {
  readonly id: string;
  readonly name: string;
  readonly goalInstanceId: string;
  readonly cardId: string | null;
  /**
   * The card's title as the app names it; null when the card is not in the current Goal's Plan,
   * undefined when the answer does not say (a transcript's agent).
   */
  readonly cardTitle?: string | null;
  readonly role: ContextAgentBoardAgentRole;
  readonly status: ContextAgentBoardAgentStatus;
  readonly createdAt: number;
  readonly updatedAt: number;
}

const EngineAgentStatus = Schema.Literals([
  "running",
  "completed",
  "failed",
  "cancelled",
  "interrupted",
]);

const AGENT_STATUSES = {
  running: "running",
  completed: "completed",
  failed: "failed",
  cancelled: "cancelled",
  interrupted: "cancelled",
} satisfies Record<typeof EngineAgentStatus.Type, ContextAgentBoardAgentStatus>;

const EngineSubagent = Schema.Struct({
  id: Schema.String,
  name: Schema.NullOr(Schema.String),
  status: Schema.String,
  createdAt: Schema.Finite,
  updatedAt: Schema.Finite,
  // Apps older than the board marker leave it out: none of their agents reads as the board's.
  board: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        goalInstanceId: Schema.String,
        cardId: Schema.NullOr(Schema.String),
        role: Schema.String,
        // The status list names the card when it belongs to the conversation's current Goal.
        cardTitle: Schema.optional(Schema.NullOr(Schema.String)),
      }),
    ),
  ),
});
const decodeSubagentList = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.Unknown)),
);
const decodeSubagent = Schema.decodeUnknownOption(EngineSubagent);
const isBoardAgentRole = Schema.is(ContextAgentBoardAgentRole);
const isEngineAgentStatus = Schema.is(EngineAgentStatus);

/** A role or status this client does not know leaves the agent out, not the whole list. */
const boardAgent = (item: unknown): Option.Option<EngineBoardAgent> =>
  Option.flatMap(decodeSubagent(item), (agent) => {
    const board = agent.board;
    if (
      board == null ||
      agent.name === null ||
      !isBoardAgentRole(board.role) ||
      !isEngineAgentStatus(agent.status)
    ) {
      return Option.none();
    }
    return Option.some({
      id: agent.id,
      name: agent.name,
      goalInstanceId: board.goalInstanceId,
      cardId: board.cardId,
      ...(board.cardTitle === undefined ? {} : { cardTitle: board.cardTitle }),
      role: board.role,
      status: AGENT_STATUSES[agent.status],
      createdAt: agent.createdAt,
      updatedAt: agent.updatedAt,
    });
  });

const decodeRefusal = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ error: Schema.String })),
);

/** The conversation's own URL, or `path` under it. */
export const sessionUrl = (appUrl: string, sessionId: string, path: string) =>
  `${normalizeAppUrl(appUrl)}/api/sessions/${encodeURIComponent(sessionId)}${path === "" ? "" : `/${path}`}`;

const readEndpoint = <A>(
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  sessionId: string,
  path: string,
  onResponse: (status: number, body: string) => EngineRead<A>,
  gone: ReadonlyArray<string> = ["session_not_found"],
): Effect.Effect<EngineRead<A>> =>
  Effect.scoped(
    httpClient.execute(HttpClientRequest.get(sessionUrl(appUrl, sessionId, path))).pipe(
      Effect.flatMap((response) =>
        Effect.map(response.text, (body): EngineRead<A> => {
          if (response.status === 404) {
            return Option.exists(decodeRefusal(body), ({ error }) => gone.includes(error))
              ? EngineRead.unknownSession()
              : unread;
          }
          return onResponse(response.status, body);
        }),
      ),
    ),
  ).pipe(
    Effect.timeout(REQUEST_TIMEOUT),
    Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
    Effect.catchCause(() => Effect.succeed(unread)),
  );

/**
 * One read of the conversation's `path`. A 404 with one of `gone` reads as the conversation the app
 * does not know: the transcript of an agent it does not have answers `subagent_not_found`.
 */
export const readSession = <A>(
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  sessionId: string,
  path: string,
  decode: (body: string) => Option.Option<A>,
  gone: ReadonlyArray<string> = ["session_not_found"],
): Effect.Effect<EngineRead<A>> =>
  readEndpoint(
    httpClient,
    appUrl,
    sessionId,
    path,
    (status, body) =>
      status !== 200
        ? unread
        : Option.match(decode(body), {
            onNone: () => unread,
            onSome: (value) => EngineRead.read({ value }),
          }),
    gone,
  );

/**
 * Goal-scoped read under `/api/sessions/:session`: 404 `not_found` stays `unread` for older
 * daemons, while 409 `goal_missing` returns `null` so a cleared Goal drops any previous view.
 */
const readGoalSession = <A>(
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  sessionId: string,
  path: string,
  decode: (body: string) => Option.Option<A>,
): Effect.Effect<EngineRead<A | null>> =>
  readEndpoint(httpClient, appUrl, sessionId, path, (status, body) => {
    if (
      status === 409 &&
      Option.exists(decodeRefusal(body), ({ error }) => error === "goal_missing")
    ) {
      return EngineRead.read({ value: null });
    }
    if (status !== 200) return unread;
    return Option.match(decode(body), {
      onNone: () => unread,
      onSome: (value) => EngineRead.read({ value }),
    });
  });

/**
 * The conversation's agents that its board started, oldest first, from the app's status list:
 * each agent's state and card without its task or answer, which the board does not show.
 */
export const readBoardAgents = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  sessionId: string,
): Effect.Effect<EngineRead<ReadonlyArray<EngineBoardAgent>>> =>
  readSession(httpClient, appUrl, sessionId, "subagents/status", (body) =>
    Option.map(decodeSubagentList(body), (items) =>
      items.flatMap((item) => Option.toArray(boardAgent(item))),
    ),
  );

/** Cuts a text the panel shows to `limit` characters. */
const cutTo = (limit: number) => (text: string) =>
  text.length <= limit ? text : `${text.slice(0, limit - 1).trimEnd()}…`;
const cutTitle = cutTo(200);
const cutStatement = cutTo(1_500);
const cutOutcome = cutTo(500);
const cutNote = cutTo(800);
const cutSignature = cutTo(2_000);
const cutWikiText = cutTo(16_000);
const cutDescription = cutTo(8_000);
const cutCriterion = cutTo(1_000);

/**
 * `GET /api/sessions/:session/board`: the Plan as cards and the Goal's outcomes. Each card and
 * outcome decodes on its own, so one this client cannot read leaves out only itself.
 */
const decodeBoardView = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      plan: Schema.optional(
        Schema.NullOr(Schema.Struct({ status: Schema.optional(Schema.String) })),
      ),
      cards: Schema.Array(Schema.Struct({ card: Schema.Unknown })),
      outcomes: Schema.optional(Schema.Array(Schema.Unknown)),
    }),
  ),
);

const EnginePlanCard = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  description: Schema.optional(Schema.String),
  status: Schema.String,
  dependsOn: Schema.optional(Schema.Array(Schema.String)),
  acceptanceCriteria: Schema.optional(Schema.Array(Schema.String)),
  outcomes: Schema.optional(Schema.Array(Schema.String)),
  // Only whether it is set matters: who put the card on hold is not shown.
  hold: Schema.optional(Schema.Unknown),
  approval: Schema.optional(
    Schema.Struct({
      review: Schema.optional(
        Schema.Struct({ decision: Schema.Literals(["ask", "block"]), reason: Schema.String }),
      ),
    }),
  ),
});
type EnginePlanCard = typeof EnginePlanCard.Type;
const decodePlanCard = Schema.decodeUnknownOption(EnginePlanCard);
const isCardStatus = Schema.is(ContextAgentCardStatus);
const isPlanStatus = Schema.is(ContextAgentPlanStatus);

const EngineOutcomeStatus = engineUnion(
  ["Unplanned", "InProgress", "AwaitingCheck", "Met", "NotMet"],
  { summary: Schema.optional(Schema.String) },
);
const OUTCOME_STATES = {
  Unplanned: () => "unplanned",
  InProgress: () => "in_progress",
  AwaitingCheck: () => "awaiting_check",
  Met: () => "met",
  NotMet: () => "not_met",
} satisfies CaseMap<typeof EngineOutcomeStatus, ContextAgentOutcomeState>;
const decodeOutcome = Schema.decodeUnknownOption(
  Schema.Struct({ id: Schema.String, text: Schema.String, status: EngineOutcomeStatus }),
);

/** A card of the Plan as the board shows it, before the kanban loop's view of it joins. */
export interface EngineBoardCard {
  readonly id: string;
  /** Its place in the Plan from 1, counting the cards this client could not read too. */
  readonly number: number;
  readonly title: string;
  readonly status: ContextAgentCardStatus;
  readonly held: boolean;
  readonly approval: ContextAgentCardApproval | null;
  readonly outcomes: ReadonlyArray<string>;
  readonly dependsOn: ReadonlyArray<string>;
}

/** The conversation's Plan as a board. */
export interface EngineBoard {
  readonly hasPlan: boolean;
  readonly planStatus: ContextAgentPlanStatus | null;
  readonly cards: ReadonlyArray<EngineBoardCard>;
  readonly outcomes: ReadonlyArray<ContextAgentBoardOutcome>;
}

const boardCard = (card: EnginePlanCard, index: number): Option.Option<EngineBoardCard> => {
  const status = card.status === "human_decision" ? "developer_decision" : card.status;
  if (!isCardStatus(status)) return Option.none();
  return Option.some({
    id: card.id,
    number: index + 1,
    title: cutTitle(card.title),
    status,
    held: card.hold !== undefined,
    approval:
      card.approval === undefined
        ? null
        : {
            review:
              card.approval.review === undefined
                ? null
                : { ...card.approval.review, reason: cutNote(card.approval.review.reason) },
          },
    outcomes: card.outcomes ?? [],
    dependsOn: card.dependsOn ?? [],
  });
};

/** The Plan's cards, in its order, and the Goal's outcomes with where each stands. */
export const readBoard = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  sessionId: string,
): Effect.Effect<EngineRead<EngineBoard>> =>
  readSession(httpClient, appUrl, sessionId, "board", (body) =>
    Option.map(decodeBoardView(body), (view) => ({
      hasPlan: view.plan != null,
      planStatus:
        view.plan?.status !== undefined && isPlanStatus(view.plan.status) ? view.plan.status : null,
      cards: view.cards.flatMap(({ card }, index) =>
        Option.toArray(
          Option.flatMap(decodePlanCard(card), (decoded) => boardCard(decoded, index)),
        ),
      ),
      outcomes: (view.outcomes ?? []).flatMap((item) =>
        Option.toArray(
          Option.map(decodeOutcome(item), (outcome): ContextAgentBoardOutcome => ({
            id: outcome.id,
            text: cutOutcome(outcome.text),
            state: EngineOutcomeStatus.match(outcome.status, OUTCOME_STATES),
            summary:
              outcome.status.summary === undefined ? null : cutOutcome(outcome.status.summary),
          })),
        ),
      ),
    })),
  );

/** The titles of the cards on the conversation's Plan, by card id. */
export const readCardTitles = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  sessionId: string,
): Effect.Effect<EngineRead<ReadonlyMap<string, string>>> =>
  Effect.map(
    readBoard(httpClient, appUrl, sessionId),
    EngineRead.$match({
      read: ({ value }) =>
        EngineRead.read({ value: new Map(value.cards.map((card) => [card.id, card.title])) }),
      unknownSession: () => EngineRead.unknownSession(),
      unread: () => unread,
    }),
  );

/** Why a checker did not pass work: only a rejection carries its words, and a change its files. */
const EngineVerdict = Schema.Struct({
  note: Schema.optional(Schema.String),
  files: Schema.optional(Schema.Array(Schema.String)),
});
type EngineVerdict = typeof EngineVerdict.Type;

const EngineFailure = engineUnion(
  ["Agent", "CutOff", "Worktree", "Verification", "GoalBranchKeptMoving", "Defect"],
  { verdict: Schema.optional(EngineVerdict) },
);
const FAILURES = {
  Agent: () => "agent",
  CutOff: () => "cut_off",
  Worktree: () => "worktree",
  Verification: () => "verification",
  GoalBranchKeptMoving: () => "goal_branch_kept_moving",
  Defect: () => "defect",
} satisfies CaseMap<typeof EngineFailure, ContextAgentCardFailure>;

/** `KanbanCardView.reason`: the hold, and what it carries. */
const EngineHold = engineUnion(
  [
    "RetryBackoff",
    "ReplanRequested",
    "RepeatedFailure",
    "MergeConflict",
    "DeadLettered",
    "GoalChanged",
    "UpstreamRegressed",
    "Yielded",
    "QuestionReconciling",
  ],
  {
    failure: Schema.optional(Schema.NullOr(Schema.Unknown)),
    verdict: Schema.optional(EngineVerdict),
    files: Schema.optional(Schema.Array(Schema.String)),
    note: Schema.optional(Schema.String),
    reason: Schema.optional(Schema.Unknown),
    questionIds: Schema.optional(Schema.Array(Schema.String)),
  },
);
const STOP_REASONS = {
  RetryBackoff: () => "retry_backoff",
  ReplanRequested: () => "replan_requested",
  RepeatedFailure: () => "repeated_failure",
  MergeConflict: () => "merge_conflict",
  DeadLettered: () => "unreadable",
  GoalChanged: () => "goal_changed",
  UpstreamRegressed: () => "upstream_regressed",
  Yielded: () => "yielded",
  QuestionReconciling: () => "question_reconciling",
} satisfies CaseMap<typeof EngineHold, ContextAgentCardStopReason>;
const decodeHoldReason = Schema.decodeUnknownOption(EngineHold);
const decodeFailure = Schema.decodeUnknownOption(EngineFailure);
const decodeYieldedNote = Schema.decodeUnknownOption(Schema.Struct({ note: Schema.String }));

const fileList = (files: ReadonlyArray<string>) => cutNote(files.join(", "));

/** What a checker's verdict says to a person: its words, or the files it changed. */
const verdictNote = (verdict: EngineVerdict | undefined): string | null =>
  verdict?.note !== undefined
    ? cutNote(verdict.note)
    : verdict?.files !== undefined && verdict.files.length > 0
      ? fileList(verdict.files)
      : null;

/** Why the loop stopped or delayed a card; none for a reason this client does not know. */
const cardStop = (reason: unknown): ContextAgentCardStop | null =>
  Option.getOrNull(
    Option.map(decodeHoldReason(reason), (hold) => {
      // A failure of a kind this client does not know still says the card stopped.
      const failure = Option.getOrUndefined(
        Option.flatMap(Option.fromNullishOr(hold.failure), decodeFailure),
      );
      const yieldedNote = Option.getOrUndefined(
        Option.map(decodeYieldedNote(hold.reason), ({ note }) => cutNote(note)),
      );
      return {
        reason: EngineHold.match(hold, STOP_REASONS),
        failure: failure === undefined ? null : EngineFailure.match(failure, FAILURES),
        note:
          hold.note !== undefined
            ? cutNote(hold.note)
            : yieldedNote !== undefined
              ? yieldedNote
              : hold.questionIds !== undefined && hold.questionIds.length > 0
                ? fileList(hold.questionIds)
                : hold.files !== undefined
                  ? fileList(hold.files)
                  : verdictNote(hold.verdict ?? failure?.verdict),
      };
    }),
  );

const EngineMerge = engineUnion(
  [
    "ResolvingConflict",
    "Verifying",
    "VerifyFailed",
    "WaitingWorktree",
    "TargetMoving",
    "AwaitingDecision",
    "Merged",
    "ManualMerge",
    "PullRequestPending",
    "PullRequestCreated",
    "PullRequestUncertain",
    "PullRequestFailed",
    "Stopped",
  ],
  {
    url: Schema.optional(Schema.String),
    files: Schema.optional(Schema.Array(Schema.String)),
    verdict: Schema.optional(EngineVerdict),
  },
);
const MERGE_STATES = {
  ResolvingConflict: () => "resolving_conflict",
  Verifying: () => "verifying",
  VerifyFailed: () => "verify_failed",
  WaitingWorktree: () => "waiting_worktree",
  TargetMoving: () => "target_moving",
  AwaitingDecision: () => "awaiting_decision",
  Merged: () => "merged",
  ManualMerge: () => "manual_merge",
  PullRequestPending: () => "pull_request_pending",
  PullRequestCreated: () => "pull_request_created",
  PullRequestUncertain: () => "pull_request_uncertain",
  PullRequestFailed: () => "pull_request_failed",
  Stopped: () => "stopped",
} satisfies CaseMap<typeof EngineMerge, ContextAgentGoalMergeState>;
const decodeMerge = Schema.decodeUnknownOption(EngineMerge);

const goalMerge = (merge: unknown): ContextAgentGoalMerge | null =>
  Option.getOrNull(
    Option.map(decodeMerge(merge), (state) => ({
      state: EngineMerge.match(state, MERGE_STATES),
      url: state.url ?? null,
      note: state.files !== undefined ? fileList(state.files) : verdictNote(state.verdict),
    })),
  );

const EngineLoop = engineUnion(["Healthy", "Retrying", "Exhausted", "Defected"], {});
const decodeLoop = Schema.decodeUnknownOption(EngineLoop);
/** A loop that ran out of retries or hit a bug stops alike: it waits for a person to restart it. */
const LOOPS = {
  Healthy: () => "healthy",
  Retrying: () => "retrying",
  Exhausted: () => "stopped",
  Defected: () => "stopped",
} satisfies CaseMap<typeof EngineLoop, ContextAgentBoardLoop>;

/**
 * `GET /api/sessions/:session/kanban`. Every field past `active` is optional, so a board that
 * does not run, or an older app, still reads.
 */
const decodeKanbanView = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      active: Schema.Boolean,
      goalInstanceId: Schema.optional(Schema.String),
      cards: Schema.optional(Schema.Array(Schema.Unknown)),
      loop: Schema.optional(Schema.Unknown),
      plannerStalled: Schema.optional(Schema.Boolean),
      goalPaused: Schema.optional(Schema.Boolean),
      allHeld: Schema.optional(Schema.Boolean),
      unjudgedCards: Schema.optional(Schema.Array(Schema.Unknown)),
      unjudgedOutcomes: Schema.optional(Schema.Array(Schema.Unknown)),
      goalCheck: Schema.optional(Schema.NullOr(Schema.Unknown)),
      schedule: Schema.optional(
        Schema.NullOr(
          Schema.Struct({
            targetBranch: Schema.optional(Schema.NullOr(Schema.String)),
            merge: Schema.optional(Schema.Unknown),
          }),
        ),
      ),
    }),
  ),
);
const decodeKanbanCard = Schema.decodeUnknownOption(
  Schema.Struct({
    cardId: Schema.String,
    reason: Schema.optional(Schema.Unknown),
    failures: Schema.optional(Schema.Finite),
    commitSha: Schema.optional(Schema.NullOr(Schema.String)),
  }),
);

/** What the kanban loop knows about a card beyond the Plan. */
export interface EngineKanbanCard {
  readonly failures: number;
  readonly stop: ContextAgentCardStop | null;
  readonly commitSha: string | null;
}

/** The Goal running as a kanban board, as its loop sees it. */
export interface EngineKanban {
  /** The Goal running as a board; null when none runs. */
  readonly goalInstanceId: string | null;
  readonly loop: ContextAgentBoardLoop;
  readonly plannerStalled: boolean;
  readonly paused: boolean;
  readonly allHeld: boolean;
  readonly unjudgedChecks: number;
  readonly targetBranch: string | null;
  readonly merge: ContextAgentGoalMerge | null;
  readonly cards: ReadonlyMap<string, EngineKanbanCard>;
}

/** Whether the conversation's Goal runs as a kanban board, and what its loop knows. */
export const readKanban = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  sessionId: string,
): Effect.Effect<EngineRead<EngineKanban>> =>
  readSession(httpClient, appUrl, sessionId, "kanban", (body) =>
    Option.map(decodeKanbanView(body), (kanban) => {
      return {
        goalInstanceId: kanban.active ? (kanban.goalInstanceId ?? null) : null,
        loop: Option.match(decodeLoop(kanban.loop), {
          onNone: (): ContextAgentBoardLoop => "healthy",
          onSome: EngineLoop.match(LOOPS),
        }),
        plannerStalled: kanban.plannerStalled ?? false,
        paused: kanban.goalPaused ?? false,
        allHeld: kanban.allHeld ?? false,
        unjudgedChecks:
          (kanban.unjudgedCards?.length ?? 0) +
          (kanban.unjudgedOutcomes?.length ?? 0) +
          (kanban.goalCheck != null ? 1 : 0),
        targetBranch: kanban.schedule?.targetBranch ?? null,
        merge: goalMerge(kanban.schedule?.merge ?? null),
        cards: new Map(
          (kanban.cards ?? []).flatMap((item) =>
            Option.toArray(
              Option.map(
                decodeKanbanCard(item),
                (card) =>
                  [
                    card.cardId,
                    {
                      failures: Math.max(0, Math.trunc(card.failures ?? 0)),
                      stop: cardStop(card.reason ?? null),
                      commitSha: card.commitSha ?? null,
                    },
                  ] as const,
              ),
            ),
          ),
        ),
      };
    }),
  );

/** The conversation's Goal: what it is after, and how it stands. */
export interface EngineGoal {
  readonly statement: string;
  readonly status: ContextAgentGoalStatus;
}

export interface EngineSessionWorkflow {
  readonly goal: EngineGoal | null;
  readonly stageOnly: boolean;
  readonly planStatus: ContextAgentPlanStatus | null;
}

/** `GET /api/sessions/:session`: its workflow's phase, Goal, stageOnly and Plan status are read. */
const decodeSessionGoal = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      workflow: Schema.Struct({
        phase: Schema.String,
        goal: Schema.NullOr(Schema.Struct({ statement: Schema.String, status: Schema.String })),
        stageOnly: Schema.optional(Schema.Boolean),
        plan: Schema.optional(
          Schema.NullOr(Schema.Struct({ status: Schema.optional(Schema.String) })),
        ),
      }),
    }),
  ),
);
const isGoalStatus = Schema.is(ContextAgentGoalStatus);

/**
 * The conversation's workflow state relevant to the board; clears Goal/stageOnly in Chat mode.
 */
export const readSessionWorkflow = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  sessionId: string,
): Effect.Effect<EngineRead<EngineSessionWorkflow>> =>
  readSession(httpClient, appUrl, sessionId, "", (body) =>
    Option.map(decodeSessionGoal(body), ({ workflow }) => {
      const inChat = workflow.phase === "chat";
      const goal = inChat ? null : workflow.goal;
      const statement = goal?.statement.trim() ?? "";
      const planStatus =
        !inChat && workflow.plan?.status !== undefined && isPlanStatus(workflow.plan.status)
          ? workflow.plan.status
          : null;
      return {
        goal:
          goal === null || statement === "" || !isGoalStatus(goal.status)
            ? null
            : { statement: cutStatement(statement), status: goal.status },
        stageOnly: !inChat && (workflow.stageOnly ?? false),
        planStatus,
      };
    }),
  );

/**
 * The conversation's Goal; null in Chat mode, before a Goal is written, or for a status this
 * client does not know.
 */
export const readGoal = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  sessionId: string,
): Effect.Effect<EngineRead<EngineGoal | null>> =>
  Effect.map(
    readSessionWorkflow(httpClient, appUrl, sessionId),
    EngineRead.$match({
      read: ({ value }) => EngineRead.read({ value: value.goal }),
      unknownSession: () => EngineRead.unknownSession(),
      unread: () => unread,
    }),
  );

/** `GET …/kanban/cards/:card/folder`: null when the card has no folder now. */
const decodeCardFolder = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.NullOr(Schema.Struct({ folder: Schema.String, branch: Schema.NullOr(Schema.String) })),
  ),
);

/**
 * One card's task and folder, read when a person opens it. Null when the app does not know the
 * conversation or the board has no such card; a failure when the app does not answer.
 */
export const readCardDetails = Effect.fn("ContextAgentEngineBoard.readCardDetails")(function* (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  sessionId: string,
  cardId: string,
): Effect.fn.Return<ContextAgentCardDetails | null, ContextAgentReadError> {
  const [board, folder] = yield* Effect.all(
    [
      readSession(httpClient, appUrl, sessionId, "board", (body) =>
        Option.map(decodeBoardView(body), (view) =>
          Option.getOrNull(
            Arr.findFirst(view.cards, ({ card }) =>
              Option.filter(decodePlanCard(card), (decoded) => decoded.id === cardId),
            ),
          ),
        ),
      ),
      readSession(
        httpClient,
        appUrl,
        sessionId,
        `kanban/cards/${encodeURIComponent(cardId)}/folder`,
        decodeCardFolder,
      ),
    ],
    { concurrency: "unbounded" },
  );
  if (isUnknownSession(board) || isUnknownSession(folder)) return null;
  if (!isRead(board) || !isRead(folder)) {
    return yield* new ContextAgentReadError({ message: "The context-agent app did not answer." });
  }
  const card = board.value;
  if (card === null) return null;
  return {
    cardId,
    description: cutDescription(card.description ?? ""),
    acceptanceCriteria: (card.acceptanceCriteria ?? []).map(cutCriterion),
    folder:
      folder.value === null ? null : { path: folder.value.folder, branch: folder.value.branch },
  };
});

/** The longest message text a transcript keeps; a card's task with its Goal fits well within. */
const MESSAGE_TEXT_LIMIT = 16_000;

const TextPart = Schema.Struct({ type: Schema.Literal("text"), content: Schema.String });
const ToolCallPart = Schema.Struct({
  type: Schema.Literal("tool-call"),
  id: Schema.String,
  name: Schema.String,
  state: Schema.String,
});
const ToolResultPart = Schema.Struct({
  type: Schema.Literal("tool-result"),
  toolCallId: Schema.String,
  state: Schema.String,
});
const decodeTextPart = Schema.decodeUnknownOption(TextPart);
const decodeToolCallPart = Schema.decodeUnknownOption(ToolCallPart);
const decodeToolResultPart = Schema.decodeUnknownOption(ToolResultPart);

/** `GET /api/sessions/:session/subagents/:subagent`: the agent and a page of its conversation. */
const decodeTranscript = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      subagent: Schema.Unknown,
      messages: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          role: Schema.String,
          parts: Schema.Array(Schema.Unknown),
        }),
      ),
      older: Schema.NullOr(Schema.String),
      /** The run still going, which `followAgentRun` follows; an older app leaves it out. */
      activeRun: Schema.optional(Schema.NullOr(Schema.Struct({ runId: Schema.String }))),
    }),
  ),
);

/** The text a transcript message keeps of a longer one. */
export const cutShort = (text: string) =>
  text.length <= MESSAGE_TEXT_LIMIT ? text : `${text.slice(0, MESSAGE_TEXT_LIMIT)}\n\n…`;

/**
 * A message as the panel shows it: its text, and the tools it called with how each ended. The
 * orchestrator's notes to the agent and thinking are left out, and so are tool arguments and
 * results, which are what make a transcript large.
 */
const transcriptMessage = (message: {
  readonly id: string;
  readonly role: string;
  readonly parts: ReadonlyArray<unknown>;
}): Option.Option<ContextAgentTranscriptMessage> => {
  if (message.role !== "user" && message.role !== "assistant") return Option.none();
  const texts = message.parts.flatMap((part) =>
    Option.toArray(Option.map(decodeTextPart(part), ({ content }) => content)),
  );
  const results = new Map(
    message.parts.flatMap((part) =>
      Option.toArray(
        Option.map(decodeToolResultPart(part), (result) => [result.toolCallId, result] as const),
      ),
    ),
  );
  const tools = message.parts.flatMap((part) =>
    Option.toArray(
      Option.map(decodeToolCallPart(part), (call): ContextAgentTranscriptTool => {
        const result = results.get(call.id);
        const failed = call.state === "error" || result?.state === "error";
        return {
          id: call.id,
          name: call.name,
          state: failed ? "failed" : result?.state === "complete" ? "done" : "running",
        };
      }),
    ),
  );
  return Option.some({
    id: message.id,
    role: message.role,
    text: cutShort(texts.join("\n\n")),
    tools,
  });
};

/** One board agent and the newest messages of its conversation, oldest first. */
export interface EngineAgentTranscript {
  readonly agent: EngineBoardAgent;
  readonly messages: ReadonlyArray<ContextAgentTranscriptMessage>;
  readonly hasOlder: boolean;
  /** The agent's run still going, whose steps are not saved yet; null when none is. */
  readonly activeRunId: string | null;
}

/**
 * The board agent's newest `limit` messages. An agent the app does not have, or one a chat run
 * started rather than the board, reads as unknown.
 */
export const readAgentTranscript = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  sessionId: string,
  agent: { readonly subagentId: string; readonly limit: number },
): Effect.Effect<EngineRead<EngineAgentTranscript | null>> =>
  readSession(
    httpClient,
    appUrl,
    sessionId,
    `subagents/${encodeURIComponent(agent.subagentId)}?limit=${agent.limit}`,
    (body) =>
      Option.map(decodeTranscript(body), (page) =>
        Option.getOrNull(
          Option.map(boardAgent(page.subagent), (found) => ({
            agent: found,
            messages: page.messages.flatMap((message) =>
              Option.toArray(transcriptMessage(message)),
            ),
            hasOlder: page.older !== null,
            activeRunId: page.activeRun?.runId ?? null,
          })),
        ),
      ),
    ["session_not_found", "subagent_not_found"],
  );

const EngineDecisionKind = JsonTaggedUnion({
  IntegrationConflict: { files: Schema.Array(Schema.String) },
  ImpactUnclear: { fromGoalVersion: Schema.Finite, toGoalVersion: Schema.Finite },
  RetryExhausted: { attempts: Schema.Finite },
  ProtectedBranchMerge: { targetBranch: Schema.String, prAvailable: Schema.Boolean },
  MergeConflict: { targetBranch: Schema.String, files: Schema.Array(Schema.String) },
  FileOverlap: { otherCardId: Schema.String, files: Schema.Array(Schema.String) },
  SpecCheckRejected: {
    check: Schema.Literals(["interface", "behavioral_spec"]),
    rejections: Schema.Finite,
    specSummary: Schema.String,
    extractedSignature: Schema.String,
    rejectionReason: Schema.String,
  },
  PreReleaseReview: {
    targetBranch: Schema.String,
    protectedBranch: Schema.Boolean,
    prAvailable: Schema.Boolean,
    domainChanges: Schema.Finite,
    adrChanges: Schema.Finite,
    vocabularyChanges: Schema.optional(Schema.Finite),
    glossaryChanges: Schema.optional(Schema.Finite),
    unansweredDefaults: Schema.Finite,
    assumptions: Schema.Finite,
  },
});
type EngineDecisionKind = typeof EngineDecisionKind.Type;
/** Only a decision that still waits for a person is shown; the others are closed. */
const isPendingDecision = Schema.is(Schema.toEncoded(JsonTaggedStruct("Pending", {})));

/** `GET …/decisions`: each request decodes on its own, so one of a newer kind leaves out itself. */
const decodeDecisionList = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.Unknown)),
);
const decodeDecision = Schema.decodeUnknownOption(
  Schema.Struct({
    requestId: Schema.String,
    goalInstanceId: Schema.String,
    cardId: Schema.String,
    kind: EngineDecisionKind,
    factsSeq: Schema.Finite,
    factsChanged: Schema.Boolean,
    createdAt: Schema.Finite,
    state: Schema.Unknown,
  }),
);

const isoTime = (millis: number) => DateTime.formatIso(DateTime.makeUnsafe(millis));

/** A conflict lists every file; the panel shows the first ones and how many more. */
const MOST_FILES = 20;
const fileNames = (files: ReadonlyArray<string>) =>
  files.length <= MOST_FILES
    ? files.map(cutTitle)
    : [...files.slice(0, MOST_FILES).map(cutTitle), `+${files.length - MOST_FILES}`];
const count = (value: number) => Math.max(0, Math.trunc(value));

const asked = (
  question: ContextAgentDecisionQuestion,
  choices: ReadonlyArray<ContextAgentDecisionChoice>,
): Pick<ContextAgentDecision, "question" | "choices"> => ({ question, choices });

/** What a decision asks, and the answers it takes in the order the engine's own page offers them. */
const decisionQuestion = (kind: EngineDecisionKind) =>
  EngineDecisionKind.match(kind, {
    IntegrationConflict: ({ files }) =>
      asked(
        ContextAgentDecisionQuestion.cases.IntegrationConflict.make({
          files: fileNames(files),
        }),
        ["resolved", "rework", "stop"],
      ),
    ImpactUnclear: ({ fromGoalVersion, toGoalVersion }) =>
      asked(
        ContextAgentDecisionQuestion.cases.ImpactUnclear.make({
          fromGoalVersion: Math.trunc(fromGoalVersion),
          toGoalVersion: Math.trunc(toGoalVersion),
        }),
        ["continue", "replace", "stop"],
      ),
    RetryExhausted: ({ attempts }) =>
      asked(
        ContextAgentDecisionQuestion.cases.RetryExhausted.make({
          attempts: count(attempts),
        }),
        ["requeue", "stop"],
      ),
    ProtectedBranchMerge: ({ targetBranch, prAvailable }) =>
      asked(
        ContextAgentDecisionQuestion.cases.ProtectedBranchMerge.make({
          targetBranch,
          pullRequestAvailable: prAvailable,
        }),
        prAvailable ? ["create_pr", "manual_merge"] : ["manual_merge"],
      ),
    MergeConflict: ({ targetBranch, files }) =>
      asked(
        ContextAgentDecisionQuestion.cases.MergeConflict.make({
          targetBranch,
          files: fileNames(files),
        }),
        ["resolved", "stop"],
      ),
    FileOverlap: ({ otherCardId, files }) =>
      asked(
        ContextAgentDecisionQuestion.cases.FileOverlap.make({
          otherCardId,
          files: fileNames(files),
        }),
        ["wait", "proceed"],
      ),
    SpecCheckRejected: ({ check, rejections, specSummary, extractedSignature, rejectionReason }) =>
      asked(
        ContextAgentDecisionQuestion.cases.SpecCheckRejected.make({
          check,
          rejections: count(rejections),
          specSummary: cutNote(specSummary),
          extractedSignature: cutSignature(extractedSignature),
          rejectionReason: cutNote(rejectionReason),
        }),
        ["redesign", "update_wiki"],
      ),
    PreReleaseReview: ({
      targetBranch,
      protectedBranch,
      prAvailable,
      domainChanges,
      adrChanges,
      vocabularyChanges,
      glossaryChanges,
      unansweredDefaults,
      assumptions,
    }) =>
      asked(
        ContextAgentDecisionQuestion.cases.PreReleaseReview.make({
          targetBranch: cutTitle(targetBranch),
          protectedBranch,
          pullRequestAvailable: prAvailable,
          domainChanges: count(domainChanges),
          adrChanges: count(adrChanges),
          vocabularyChanges: count(vocabularyChanges ?? glossaryChanges ?? 0),
          unansweredDefaults: count(unansweredDefaults),
          assumptions: count(assumptions),
        }),
        protectedBranch
          ? prAvailable
            ? ["create_pr", "manual_merge", "rework"]
            : ["manual_merge", "rework"]
          : ["merge", "rework"],
      ),
  });

/** The cards' decisions that wait for a person, oldest first. */
export const readDecisions = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  sessionId: string,
): Effect.Effect<EngineRead<ReadonlyArray<ContextAgentDecision>>> =>
  readSession(httpClient, appUrl, sessionId, "decisions", (body) =>
    Option.map(decodeDecisionList(body), (items) =>
      items
        .flatMap((item) => Option.toArray(decodeDecision(item)))
        .filter((request) => isPendingDecision(request.state))
        .toSorted((left, right) => left.createdAt - right.createdAt)
        .map((request): ContextAgentDecision => ({
          requestId: request.requestId,
          goalInstanceId: request.goalInstanceId,
          cardId: request.cardId,
          factsSeq: count(request.factsSeq),
          factsChanged: request.factsChanged,
          ...decisionQuestion(request.kind),
          askedAt: isoTime(request.createdAt),
        })),
    ),
  );

/** `GET …/approvals`: calls waiting for a person that could not pause their run. */
const decodeApprovalList = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.Unknown)),
);
const decodeApproval = Schema.decodeUnknownOption(
  Schema.Struct({
    id: Schema.String,
    requester: Schema.Unknown,
    toolName: Schema.String,
    argumentsJson: Schema.String,
    reason: Schema.String,
    askedBy: Schema.String,
    createdAt: Schema.Finite,
  }),
);
/** A call one of the conversation's agents asked for; an outside agent's requests read as none. */
const decodeSubagentRequester = Schema.decodeUnknownOption(
  JsonTaggedStruct("subagent", { subagentId: Schema.String }),
);
/** The argument that says most about what a call does, when the call has one. */
const decodeCallSubject = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      command: Schema.optional(Schema.String),
      cmd: Schema.optional(Schema.String),
      path: Schema.optional(Schema.String),
      file_path: Schema.optional(Schema.String),
      filePath: Schema.optional(Schema.String),
      url: Schema.optional(Schema.String),
      pattern: Schema.optional(Schema.String),
      query: Schema.optional(Schema.String),
    }),
  ),
);
const cutDetail = cutTo(300);

/** What a call would do in a line: its command, path or address, or else its arguments. */
const callDetail = (argumentsJson: string) => {
  const subject = Option.flatMap(decodeCallSubject(argumentsJson), (call) =>
    Option.fromNullishOr(
      call.command ??
        call.cmd ??
        call.path ??
        call.file_path ??
        call.filePath ??
        call.url ??
        call.pattern ??
        call.query,
    ),
  );
  return cutDetail(
    Option.getOrElse(subject, () => argumentsJson)
      .replace(/\s+/gu, " ")
      .trim(),
  );
};

/**
 * The tool calls of the conversation's agents that wait for a person, oldest first. An outside
 * agent's own requests are left out: they belong to a prompt, which asks them in the thread.
 */
export const readToolApprovals = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  sessionId: string,
): Effect.Effect<EngineRead<ReadonlyArray<ContextAgentToolApproval>>> =>
  readSession(httpClient, appUrl, sessionId, "approvals", (body) =>
    Option.map(decodeApprovalList(body), (items) =>
      items
        .flatMap((item) => Option.toArray(decodeApproval(item)))
        .toSorted((left, right) => left.createdAt - right.createdAt)
        .flatMap(({ requester, ...approval }) =>
          Option.toArray(
            Option.map(
              decodeSubagentRequester(requester),
              ({ subagentId }): ContextAgentToolApproval => ({
                id: approval.id,
                subagentId,
                toolName: cutTitle(approval.toolName),
                detail: callDetail(approval.argumentsJson),
                reason: cutDetail(approval.reason),
                askedBy: approval.askedBy === "every_call" ? "every_call" : "review",
                askedAt: isoTime(approval.createdAt),
              }),
            ),
          ),
        ),
    ),
  );

/** `POST …/subagents/:subagent/messages`: which way the message went. */
const EngineMessageSent = engineUnion(["Queued", "CardReopened", "SentToPlanner"], {});
const decodeMessageSent = Schema.decodeUnknownOption(Schema.fromJsonString(EngineMessageSent));

const DELIVERIES = {
  Queued: () => "queued",
  CardReopened: () => "card_reopened",
  SentToPlanner: () => "sent_to_planner",
} satisfies CaseMap<typeof EngineMessageSent, ContextAgentCardAgentMessageDelivery>;

/** The app's refusals a person can act on; any other is `refused`. */
const REFUSALS = {
  subagent_not_found: "agent_not_found",
  session_not_found: "agent_not_found",
  agent_finished: "agent_finished",
  empty_message: "empty_message",
} satisfies Record<string, ContextAgentCommandError["reason"]>;

const commandError = (reason: ContextAgentCommandError["reason"], message: string) =>
  new ContextAgentCommandError({ reason, message });

/**
 * One command to the conversation: posts `body` to `path` and reads the answer with `accept`, by
 * its status and body. A refusal with one of `refusals` keeps its reason; any other is `refused`.
 */
const postCommand = <A>(
  httpClient: HttpClient.HttpClient,
  request: {
    readonly appUrl: string;
    readonly sessionId: string;
    readonly path: string;
    readonly body: object;
    /** What the refusal message names, as in "refused the message". */
    readonly what: string;
    readonly refusals: Readonly<Record<string, ContextAgentCommandError["reason"]>>;
    readonly accept: (status: number, body: string) => Option.Option<A>;
  },
): Effect.Effect<A, ContextAgentCommandError> =>
  Effect.scoped(
    HttpClientRequest.post(sessionUrl(request.appUrl, request.sessionId, request.path)).pipe(
      HttpClientRequest.bodyJsonUnsafe(request.body),
      httpClient.execute,
      Effect.flatMap((response) => Effect.map(response.text, (body) => ({ response, body }))),
    ),
  ).pipe(
    Effect.timeout(REQUEST_TIMEOUT),
    Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
    Effect.catchCause(() =>
      Effect.fail(commandError("unreachable", "The context-agent app did not answer.")),
    ),
    Effect.flatMap(({ response, body }) => {
      if (response.status >= 200 && response.status < 300) {
        return Effect.fromOption(request.accept(response.status, body)).pipe(
          Effect.mapError(() =>
            commandError("refused", "The context-agent app's answer was unreadable."),
          ),
        );
      }
      const refusal = Option.getOrNull(Option.map(decodeRefusal(body), ({ error }) => error));
      const reason =
        refusal !== null && Object.hasOwn(request.refusals, refusal)
          ? (request.refusals[refusal] ?? "refused")
          : "refused";
      return Effect.fail(
        commandError(
          reason,
          `The context-agent app refused ${request.what} (${response.status}${refusal === null ? "" : ` ${refusal}`}).`,
        ),
      );
    }),
  );

/** Sends a person's message to one of the conversation's agents. */
export const sendAgentMessage = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  sessionId: string,
  message: { readonly subagentId: string; readonly text: string },
): Effect.Effect<ContextAgentCardAgentMessageDelivery, ContextAgentCommandError> =>
  postCommand(httpClient, {
    appUrl,
    sessionId,
    path: `subagents/${encodeURIComponent(message.subagentId)}/messages`,
    body: { text: message.text },
    what: "the message",
    refusals: REFUSALS,
    accept: (status, body) =>
      status === 201 || status === 202
        ? Option.map(decodeMessageSent(body), EngineMessageSent.match(DELIVERIES))
        : Option.none(),
  });

/**
 * Refusals that say what a person answered no longer waits: the decision closed or moved to
 * another Goal, the card left the Plan or stopped waiting for approval, or the tool call was
 * answered or timed out.
 */
const NOT_WAITING = {
  request_closed: "not_waiting",
  request_missing: "not_waiting",
  request_mismatch: "not_waiting",
  goal_superseded: "not_waiting",
  card_missing: "not_waiting",
  card_finished: "not_waiting",
  card_held: "not_waiting",
  card_not_held: "not_waiting",
  card_running: "not_waiting",
  card_not_waiting: "not_waiting",
  card_not_pending: "not_waiting",
  card_status_changed: "not_waiting",
  not_kanban: "not_waiting",
  plan_missing: "not_waiting",
  plan_closed: "not_waiting",
  plan_version_conflict: "facts_changed",
  approval_not_pending: "not_waiting",
} satisfies Record<string, ContextAgentCommandError["reason"]>;

const DECISION_REFUSALS = {
  ...NOT_WAITING,
  facts_changed: "facts_changed",
  answer_conflict: "answer_conflict",
} satisfies Record<string, ContextAgentCommandError["reason"]>;

const anyAnswer = () => Option.some(undefined);

/** A decision's answer as the app takes it: the choice, under the decision's kind. */
const EngineDecisionAnswer = engineUnion(ContextAgentDecisionKind.literals, {
  choice: ContextAgentDecisionChoice,
});
const encodeDecisionAnswer = Schema.encodeEffect(EngineDecisionAnswer);

/**
 * Answers a card's decision for the facts the person saw. A 409 `facts_changed` means the request
 * has newer facts: the person looks again before answering.
 */
export const answerDecision = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  sessionId: string,
  answer: typeof ContextAgentCommand.cases.AnswerDecision.Type,
): Effect.Effect<void, ContextAgentCommandError> =>
  encodeDecisionAnswer(
    EngineDecisionAnswer.cases[answer.kind].make({ choice: answer.choice }),
  ).pipe(
    Effect.orDie,
    Effect.flatMap((engineAnswer) =>
      postCommand(httpClient, {
        appUrl,
        sessionId,
        path: `decisions/${encodeURIComponent(answer.requestId)}`,
        body: {
          goalInstanceId: answer.goalInstanceId,
          cardId: answer.cardId,
          factsSeq: answer.factsSeq,
          answer: engineAnswer,
        },
        what: "the answer",
        refusals: DECISION_REFUSALS,
        accept: anyAnswer,
      }),
    ),
  );

/** `POST …/kanban`: a board change applied (200), or stored for the Goal's planner (202). */
const EngineBoardChange = engineUnion(["Applied", "Requested"], {});
const decodeBoardChange = Schema.decodeUnknownOption(Schema.fromJsonString(EngineBoardChange));
const BOARD_CHANGES = {
  Applied: () => "applied",
  Requested: () => "requested",
} satisfies CaseMap<typeof EngineBoardChange, "applied" | "requested">;
const decodeLoopRestarted = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ restarted: Schema.Literal(true) })),
);
const decodeUnjudgedChecksRerun = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ rechecked: Schema.Literal(true) })),
);

/** What a person does to a card or the board's loop, as `POST …/kanban` takes it. */
export const EngineKanbanCommand = JsonTaggedUnion({
  Approve: { cardId: Schema.String },
  Cancel: { cardId: Schema.String },
  Hold: { cardId: Schema.String },
  Release: { cardId: Schema.String },
  RestartLoop: {},
  /** Runs the unjudged checks again, under the name engine 0.11.4 takes. */
  RecheckOutcomes: {},
});
export type EngineKanbanCommand = typeof EngineKanbanCommand.Type;
const isRestartLoop = EngineKanbanCommand.guards.RestartLoop;
const isRecheckOutcomes = EngineKanbanCommand.guards.RecheckOutcomes;
const encodeKanbanCommand = Schema.encodeEffect(EngineKanbanCommand);

/**
 * Approves, cancels, holds or releases a card, restarts the board's loop, or reruns checks that
 * ended without a verdict. A card's answer says whether the change applied or waits for the
 * Goal's planner, which reconciles a change to a running card.
 */
export const changeKanban = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  sessionId: string,
  command: EngineKanbanCommand,
): Effect.Effect<"applied" | "requested", ContextAgentCommandError> =>
  encodeKanbanCommand(command).pipe(
    Effect.orDie,
    Effect.flatMap((body) =>
      postCommand(httpClient, {
        appUrl,
        sessionId,
        path: "kanban",
        body,
        what: isRestartLoop(command)
          ? "the restart"
          : isRecheckOutcomes(command)
            ? "the rerun of the unjudged checks"
            : "the card change",
        refusals: NOT_WAITING,
        accept: (_status, answer) =>
          isRestartLoop(command)
            ? Option.as(decodeLoopRestarted(answer), "applied" as const)
            : isRecheckOutcomes(command)
              ? Option.as(decodeUnjudgedChecksRerun(answer), "applied" as const)
              : Option.map(decodeBoardChange(answer), EngineBoardChange.match(BOARD_CHANGES)),
      }),
    ),
  );

const EngineSessionMove = JsonTaggedUnion({
  Move: { move: Schema.Literal("run") },
});
const encodeSessionMove = Schema.encodeEffect(EngineSessionMove);

const START_REFUSALS = {
  goal_missing: "goal_missing",
  spec_empty: "spec_empty",
  spec_impure: "domain_impure",
  plan_not_ready: "not_waiting",
  plan_outdated: "facts_changed",
  goal_not_active: "not_waiting",
  goal_terminal: "not_waiting",
} satisfies Record<string, ContextAgentCommandError["reason"]>;

/** Approves a staged `ready` Plan (`Move` `run`), starting the Goal board and clearing `stageOnly`. */
export const startGoalBoard = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  sessionId: string,
): Effect.Effect<void, ContextAgentCommandError> =>
  encodeSessionMove(EngineSessionMove.cases.Move.make({ move: "run" })).pipe(
    Effect.orDie,
    Effect.flatMap((body) =>
      postCommand(httpClient, {
        appUrl,
        sessionId,
        path: "",
        body,
        what: "starting the board",
        refusals: START_REFUSALS,
        accept: anyAnswer,
      }),
    ),
  );

/** Answers a board agent's tool call that waits for a person. */
export const answerToolApproval = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  sessionId: string,
  answer: { readonly approvalId: string; readonly approved: boolean },
): Effect.Effect<void, ContextAgentCommandError> =>
  postCommand(httpClient, {
    appUrl,
    sessionId,
    path: `approvals/${encodeURIComponent(answer.approvalId)}`,
    body: { approved: answer.approved },
    what: "the answer",
    refusals: NOT_WAITING,
    accept: anyAnswer,
  });

const EngineAdrStatus = JsonTaggedUnion({
  accepted: {},
  superseded: { supersededBy: Schema.optional(Schema.String) },
});

const EngineWikiProvenance = Schema.Struct({
  source: ContextAgentWikiProvenanceSource,
  quote: Schema.String,
  nodeId: Schema.optional(Schema.String),
});

const EngineWikiRejectedAlternative = Schema.Struct({
  alternative: Schema.String,
  reason: Schema.String,
});

const EngineWikiSpecAnchor = Schema.Struct({
  specKind: Schema.Literals(["e2e", "scenario", "unit"]),
  specRef: Schema.String,
});

const EngineDomainRule = Schema.Struct({
  slug: Schema.String,
  ruleId: Schema.String,
  body: Schema.String,
  provenance: EngineWikiProvenance,
  specAnchor: Schema.optional(EngineWikiSpecAnchor),
});

const decodeDomainRule = Schema.decodeUnknownOption(EngineDomainRule);

const EngineDomainPage = Schema.Struct({
  slug: Schema.String,
  title: Schema.String,
  summary: Schema.String,
  rules: Schema.Array(Schema.Unknown),
});

const EngineAdr = Schema.Struct({
  adrId: Schema.String,
  title: Schema.String,
  status: EngineAdrStatus,
  problem: Schema.String,
  decision: Schema.String,
  rejectedAlternatives: Schema.optional(Schema.Array(EngineWikiRejectedAlternative)),
  invariants: Schema.Array(Schema.String),
  relatedDomainSlugs: Schema.Array(Schema.String),
  modulePaths: Schema.Array(Schema.String),
});

const EngineVocabularyTerm = Schema.Struct({
  domainTerm: Schema.String,
  codeTerm: Schema.String,
  meaning: Schema.String,
  forbiddenSynonyms: Schema.Array(Schema.String),
  provenance: Schema.optional(EngineWikiProvenance),
});

// Accept legacy 0.11.4 "glossary_term" alongside "vocabulary_term".
const EngineWikiEntryKind = Schema.Literals([
  "domain_page",
  "domain_rule",
  "knowledge_article",
  "adr",
  "vocabulary_term",
  "glossary_term",
]);

const mapWikiEntryKind = (kind: typeof EngineWikiEntryKind.Type): ContextAgentWikiEntryKind =>
  kind === "glossary_term" ? "vocabulary_term" : kind;

const EngineWikiConflict = JsonTaggedUnion({
  overlay_overlap: {
    kind: EngineWikiEntryKind,
    key: Schema.String,
    otherGoalInstanceId: Schema.String,
  },
  base_changed: {
    kind: EngineWikiEntryKind,
    key: Schema.String,
    baseRevisionAtOpen: Schema.Finite,
    changedRevision: Schema.Finite,
  },
});

const decodeWikiDomainPage = Schema.decodeUnknownOption(
  Schema.Struct({ value: EngineDomainPage, fromOverlay: Schema.Boolean }),
);
const decodeWikiAdr = Schema.decodeUnknownOption(
  Schema.Struct({ value: EngineAdr, fromOverlay: Schema.Boolean }),
);
const decodeWikiVocabularyTerm = Schema.decodeUnknownOption(
  Schema.Struct({ value: EngineVocabularyTerm, fromOverlay: Schema.Boolean }),
);
const decodeWikiConflict = Schema.decodeUnknownOption(EngineWikiConflict);
const decodeSessionWikiView = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      goalInstanceId: Schema.optional(Schema.NullOr(Schema.String)),
      overlayStatus: Schema.NullOr(ContextAgentWikiOverlayStatus),
      view: Schema.Struct({
        baseRevision: Schema.Finite,
        domainPages: Schema.Array(Schema.Unknown),
        adrs: Schema.Array(Schema.Unknown),
        vocabularyTerms: Schema.optional(Schema.Array(Schema.Unknown)),
        glossaryTerms: Schema.optional(Schema.Array(Schema.Unknown)),
      }),
      diff: Schema.Struct({ summaryMarkdown: Schema.String }),
      conflicts: Schema.Array(Schema.Unknown),
    }),
  ),
);

export interface EngineGoalWiki {
  readonly goalInstanceId: string | null;
  readonly wiki: ContextAgentGoalWiki;
}

/** The Goal's effective wiki view, Overlay diff summary and conflicts; null when the conversation has no Goal. */
export const readWiki = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  sessionId: string,
): Effect.Effect<EngineRead<EngineGoalWiki | null>> =>
  readGoalSession(httpClient, appUrl, sessionId, "wiki", (body) =>
    Option.map(decodeSessionWikiView(body), (wiki): EngineGoalWiki => {
      const domainPages = wiki.view.domainPages.flatMap((item) =>
        Option.toArray(
          Option.map(decodeWikiDomainPage(item), ({ value, fromOverlay }) => ({
            slug: value.slug,
            title: cutTitle(value.title),
            summary: cutNote(value.summary),
            rules: value.rules.flatMap((rawRule) =>
              Option.toArray(
                Option.map(decodeDomainRule(rawRule), (rule) => ({
                  slug: rule.slug,
                  ruleId: rule.ruleId,
                  body: cutNote(rule.body),
                  provenance: {
                    source: rule.provenance.source,
                    quote: cutNote(rule.provenance.quote),
                    ...(rule.provenance.nodeId === undefined
                      ? {}
                      : { nodeId: rule.provenance.nodeId }),
                  },
                  specAnchor:
                    rule.specAnchor === undefined
                      ? null
                      : {
                          specKind: rule.specAnchor.specKind,
                          specRef: cutTitle(rule.specAnchor.specRef),
                        },
                })),
              ),
            ),
            fromOverlay,
          })),
        ),
      );
      const adrs = wiki.view.adrs.flatMap((item) =>
        Option.toArray(
          Option.map(decodeWikiAdr(item), ({ value, fromOverlay }) => {
            const status = EngineAdrStatus.match(value.status, {
              accepted: () => ({ status: "accepted" as const, supersededBy: null }),
              superseded: ({ supersededBy }) => ({
                status: "superseded" as const,
                supersededBy: supersededBy === undefined ? null : cutTitle(supersededBy),
              }),
            });
            return {
              adrId: value.adrId,
              title: cutTitle(value.title),
              ...status,
              problem: cutNote(value.problem),
              decision: cutNote(value.decision),
              ...(value.rejectedAlternatives === undefined
                ? {}
                : {
                    rejectedAlternatives: value.rejectedAlternatives.map((entry) => ({
                      alternative: cutTitle(entry.alternative),
                      reason: cutNote(entry.reason),
                    })),
                  }),
              invariants: value.invariants.map(cutNote),
              relatedDomainSlugs: value.relatedDomainSlugs.map(cutTitle),
              modulePaths: value.modulePaths.map(cutTitle),
              fromOverlay,
            };
          }),
        ),
      );
      const vocabularyTerms = (wiki.view.vocabularyTerms ?? wiki.view.glossaryTerms ?? []).flatMap(
        (item) =>
          Option.toArray(
            Option.map(decodeWikiVocabularyTerm(item), ({ value, fromOverlay }) => ({
              domainTerm: cutTitle(value.domainTerm),
              codeTerm: cutTitle(value.codeTerm),
              meaning: cutNote(value.meaning),
              forbiddenSynonyms: value.forbiddenSynonyms.map(cutTitle),
              ...(value.provenance === undefined
                ? {}
                : {
                    provenance: {
                      source: value.provenance.source,
                      quote: cutNote(value.provenance.quote),
                      ...(value.provenance.nodeId === undefined
                        ? {}
                        : { nodeId: value.provenance.nodeId }),
                    },
                  }),
              fromOverlay,
            })),
          ),
      );
      const conflicts = wiki.conflicts.flatMap((item) =>
        Option.toArray(
          Option.map(decodeWikiConflict(item), (conflict) =>
            EngineWikiConflict.match(conflict, {
              overlay_overlap: ({ kind, key, otherGoalInstanceId }) =>
                ContextAgentWikiConflict.cases.OverlayOverlap.make({
                  kind: mapWikiEntryKind(kind),
                  key: cutTitle(key),
                  otherGoalInstanceId,
                }),
              base_changed: ({ kind, key, baseRevisionAtOpen, changedRevision }) =>
                ContextAgentWikiConflict.cases.BaseChanged.make({
                  kind: mapWikiEntryKind(kind),
                  key: cutTitle(key),
                  baseRevisionAtOpen: count(baseRevisionAtOpen),
                  changedRevision: count(changedRevision),
                }),
            }),
          ),
        ),
      );
      return {
        goalInstanceId: wiki.goalInstanceId ?? null,
        wiki: {
          overlayStatus: wiki.overlayStatus,
          baseRevision: count(wiki.view.baseRevision),
          hasSpec:
            domainPages.some((page) => page.fromOverlay) || adrs.some((adr) => adr.fromOverlay),
          domainPages,
          adrs,
          vocabularyTerms,
          diffSummaryMarkdown: cutWikiText(wiki.diff.summaryMarkdown),
          conflicts,
        },
      };
    }),
  );

const EngineQuestionChoice = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  experience: Schema.String,
  buildCost: Schema.String,
});

const EngineSuggestedGoal = Schema.Struct({
  statement: Schema.String,
  rationale: Schema.String,
});

const EngineQuestionAnswer = Schema.Struct({
  choiceId: Schema.String,
  note: Schema.optional(Schema.String),
  resolution: ContextAgentQuestionResolution,
  suggestedGoal: Schema.optional(EngineSuggestedGoal),
  answeredAt: Schema.String,
});

const EngineDomainQuestion = Schema.Struct({
  questionId: Schema.String,
  number: Schema.Finite,
  recipientRole: Schema.String,
  origin: ContextAgentQuestionOrigin,
  question: Schema.String,
  context: Schema.String,
  choices: Schema.Array(EngineQuestionChoice),
  defaultChoiceId: Schema.String,
  defaultRationale: Schema.String,
  affectedRuleIds: Schema.Array(Schema.String),
  affectedCardIds: Schema.Array(Schema.String),
  answer: Schema.NullOr(EngineQuestionAnswer),
});

const EngineQuestionBundle = Schema.Struct({
  recipientRole: Schema.String,
  questionIds: Schema.Array(Schema.String),
  copyText: Schema.String,
});

const decodeDomainQuestion = Schema.decodeUnknownOption(EngineDomainQuestion);
const decodeQuestionBundle = Schema.decodeUnknownOption(EngineQuestionBundle);
const decodeSessionQuestionsView = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      goalInstanceId: Schema.optional(Schema.NullOr(Schema.String)),
      questions: Schema.Array(Schema.Unknown),
      reconcilingCount: Schema.Finite,
      bundles: Schema.Array(Schema.Unknown),
      allCopyText: Schema.String,
    }),
  ),
);

export interface EngineGoalQuestions {
  readonly goalInstanceId: string | null;
  readonly questions: ContextAgentGoalQuestions;
}

/** The Goal's domain questions, copy bundles and answers; null when the conversation has no Goal. */
export const readQuestions = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  sessionId: string,
): Effect.Effect<EngineRead<EngineGoalQuestions | null>> =>
  readGoalSession(httpClient, appUrl, sessionId, "questions", (body) =>
    Option.map(decodeSessionQuestionsView(body), (view): EngineGoalQuestions => ({
      goalInstanceId: view.goalInstanceId ?? null,
      questions: {
        questions: view.questions.flatMap((item) =>
          Option.toArray(
            Option.map(decodeDomainQuestion(item), (question) => ({
              questionId: question.questionId,
              number: count(question.number),
              recipientRole: cutTitle(question.recipientRole),
              origin: question.origin,
              question: cutNote(question.question),
              context: cutNote(question.context),
              choices: question.choices.map((choice) => ({
                id: choice.id,
                label: cutTitle(choice.label),
                experience: cutNote(choice.experience),
                buildCost: cutNote(choice.buildCost),
              })),
              defaultChoiceId: question.defaultChoiceId,
              defaultRationale: cutNote(question.defaultRationale),
              affectedRuleIds: question.affectedRuleIds.map(cutTitle),
              affectedCardIds: question.affectedCardIds,
              answer:
                question.answer === null
                  ? null
                  : {
                      choiceId: question.answer.choiceId,
                      note:
                        question.answer.note === undefined ? null : cutNote(question.answer.note),
                      resolution: question.answer.resolution,
                      suggestedGoal:
                        question.answer.suggestedGoal === undefined
                          ? null
                          : {
                              statement: cutStatement(question.answer.suggestedGoal.statement),
                              rationale: cutNote(question.answer.suggestedGoal.rationale),
                            },
                      answeredAt: question.answer.answeredAt,
                    },
            })),
          ),
        ),
        reconcilingCount: count(view.reconcilingCount),
        bundles: view.bundles.flatMap((item) =>
          Option.toArray(
            Option.map(decodeQuestionBundle(item), (bundle) => ({
              recipientRole: cutTitle(bundle.recipientRole),
              questionIds: bundle.questionIds,
              copyText: cutWikiText(bundle.copyText),
            })),
          ),
        ),
        allCopyText: cutWikiText(view.allCopyText),
      },
    })),
  );

const EngineAssumption = Schema.Struct({
  assumptionId: Schema.String,
  summary: Schema.String,
  rationale: Schema.String,
  cardId: Schema.NullOr(Schema.String),
  recordedBy: ContextAgentAssumptionRecorder,
  createdAt: Schema.String,
});

const decodeAssumption = Schema.decodeUnknownOption(EngineAssumption);
const decodeBriefingView = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      goalInstanceId: Schema.optional(Schema.NullOr(Schema.String)),
      overlayStatus: Schema.NullOr(ContextAgentWikiOverlayStatus),
      wikiDiff: Schema.Struct({ summaryMarkdown: Schema.String }),
      assumptions: Schema.Array(Schema.Unknown),
      canRelease: Schema.Boolean,
    }),
  ),
);

export interface EnginePreReleaseBriefing {
  readonly goalInstanceId: string | null;
  readonly briefing: ContextAgentPreReleaseBriefing;
}

/** The Goal's Checkpoint ② pre-release briefing without code diffs; null without a Goal. */
export const readBriefing = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  sessionId: string,
): Effect.Effect<EngineRead<EnginePreReleaseBriefing | null>> =>
  readGoalSession(httpClient, appUrl, sessionId, "briefing", (body) =>
    Option.map(decodeBriefingView(body), (view): EnginePreReleaseBriefing => ({
      goalInstanceId: view.goalInstanceId ?? null,
      briefing: {
        overlayStatus: view.overlayStatus,
        summaryMarkdown: cutWikiText(view.wikiDiff.summaryMarkdown),
        assumptions: view.assumptions.flatMap((item) =>
          Option.toArray(
            Option.map(decodeAssumption(item), (assumption) => ({
              assumptionId: assumption.assumptionId,
              summary: cutNote(assumption.summary),
              rationale: cutNote(assumption.rationale),
              cardId: assumption.cardId,
              recordedBy: assumption.recordedBy,
              createdAt: assumption.createdAt,
            })),
          ),
        ),
        canRelease: view.canRelease,
      },
    })),
  );

const EngineWikiCommand = JsonTaggedUnion({ ApproveOverlay: {}, ReopenOverlay: {} });
const encodeWikiCommand = Schema.encodeEffect(EngineWikiCommand);
const decodeWikiCommandResult = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ overlayStatus: Schema.NullOr(ContextAgentWikiOverlayStatus) }),
  ),
);
const WIKI_REFUSALS = {
  goal_missing: "goal_missing",
  spec_empty: "spec_empty",
  domain_impure: "domain_impure",
  overlay_not_active: "overlay_not_active",
  overlay_not_found: "overlay_not_found",
} satisfies Record<string, ContextAgentCommandError["reason"]>;

/** Locks (`ApproveOverlay`) or reopens (`ReopenOverlay`) the Goal's wiki spec Overlay. */
export const changeWikiOverlay = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  sessionId: string,
  action: "ApproveOverlay" | "ReopenOverlay",
): Effect.Effect<ContextAgentWikiOverlayStatus | null, ContextAgentCommandError> =>
  encodeWikiCommand(EngineWikiCommand.cases[action].make({})).pipe(
    Effect.orDie,
    Effect.flatMap((body) =>
      postCommand(httpClient, {
        appUrl,
        sessionId,
        path: "wiki",
        body,
        what: action === "ApproveOverlay" ? "the spec approval" : "reopening the spec",
        refusals: WIKI_REFUSALS,
        accept: (_status, answer) =>
          Option.map(decodeWikiCommandResult(answer), ({ overlayStatus }) => overlayStatus),
      }),
    ),
  );

const decodeQuestionAnswerResult = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ resolution: ContextAgentQuestionResolution })),
);
const QUESTION_REFUSALS = {
  goal_missing: "goal_missing",
  question_not_found: "question_not_found",
  choice_invalid: "choice_invalid",
} satisfies Record<string, ContextAgentCommandError["reason"]>;

/** Records an answer to a Goal domain question (4-A reconciliation). */
export const answerDomainQuestion = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  sessionId: string,
  input: {
    readonly questionId: string;
    readonly choiceId: string;
    readonly note?: string;
  },
): Effect.Effect<ContextAgentQuestionResolution, ContextAgentCommandError> => {
  const trimmedNote = input.note?.trim();
  return postCommand(httpClient, {
    appUrl,
    sessionId,
    path: `questions/${encodeURIComponent(input.questionId)}`,
    body: {
      choiceId: input.choiceId,
      ...(trimmedNote ? { note: trimmedNote } : {}),
    },
    what: "the question answer",
    refusals: QUESTION_REFUSALS,
    accept: (_status, answer) =>
      Option.map(decodeQuestionAnswerResult(answer), ({ resolution }) => resolution),
  });
};
