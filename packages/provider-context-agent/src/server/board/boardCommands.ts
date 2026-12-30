/**
 * What a person does to a conversation's board, as commands to the context-agent engine: messages to
 * its agents, answers it waits for, and changes of its Goal tasks, its orchestration and its spec.
 *
 * @module provider-context-agent/server/board/boardCommands
 */
import {
  ContextAgentGoalTaskAgentMessageDelivery,
  type ContextAgentCommand,
  type ContextAgentGoalApproval,
  ContextAgentCommandError,
  ContextAgentDomainQuestionResolution,
  ContextAgentWikiOverlayStatus,
} from "@t3tools/contracts/contextAgentBoard";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import type * as HttpClient from "effect/http/HttpClient";

import { readAs } from "../engineSchema.ts";
import {
  type CommandRefusals,
  EngineRead,
  postSessionCommand,
  readCommandAnswer,
} from "../engineSession.ts";
import { CaseName, JsonTaggedUnion } from "../engineUnion.ts";
import { engineDecisionKind, readRunningBoard } from "./engineBoard.ts";

const MESSAGE_REFUSALS: CommandRefusals = {
  subagent_not_found: "agent_not_found",
  session_not_found: "agent_not_found",
  agent_finished: "agent_finished",
  empty_message: "empty_message",
};

/**
 * Refusals that say what a person answered no longer waits: the decision closed or moved to
 * another Goal, the Goal task left the Plan or stopped waiting for approval, or the tool call was
 * answered or timed out.
 */
const NOT_WAITING: CommandRefusals = {
  ...Record.fromIterableWith(
    [
      "request_closed",
      "request_missing",
      "request_mismatch",
      "goal_superseded",
      "goal_task_missing",
      "goal_task_finished",
      "goal_task_suspended",
      "goal_task_not_suspended",
      "goal_task_running",
      "goal_task_not_waiting",
      "goal_task_not_pending",
      "goal_task_status_changed",
      "board_not_running",
      "plan_missing",
      "plan_closed",
      "approval_not_pending",
    ],
    (code) => [code, "not_waiting"] as const,
  ),
  plan_version_conflict: "facts_changed",
};

const DECISION_REFUSALS: CommandRefusals = {
  ...NOT_WAITING,
  facts_changed: "facts_changed",
  answer_conflict: "answer_conflict",
};

const START_REFUSALS: CommandRefusals = {
  goal_missing: "goal_missing",
  spec_empty: "spec_empty",
  spec_impure: "domain_impure",
  plan_not_ready: "not_waiting",
  plan_outdated: "facts_changed",
  goal_not_active: "not_waiting",
  goal_terminal: "not_waiting",
};

const WIKI_REFUSALS: CommandRefusals = {
  spec_changed: "facts_changed",
  goal_missing: "goal_missing",
  spec_empty: "spec_empty",
  domain_impure: "domain_impure",
  overlay_not_active: "overlay_not_active",
  overlay_not_found: "overlay_not_found",
};

const QUESTION_REFUSALS: CommandRefusals = {
  goal_missing: "goal_missing",
  question_not_found: "question_not_found",
  choice_invalid: "choice_invalid",
};

const readDelivery = readCommandAnswer(
  Schema.Struct({ type: CaseName(ContextAgentGoalTaskAgentMessageDelivery) }),
);

/** Sends a person's message to one of the conversation's agents. */
export const sendAgentMessage = (
  httpClient: HttpClient.HttpClient,
  engineUrl: string,
  sessionId: string,
  { subagentId, text }: { readonly subagentId: string; readonly text: string },
): Effect.Effect<ContextAgentGoalTaskAgentMessageDelivery, ContextAgentCommandError> =>
  postSessionCommand(httpClient, engineUrl, sessionId, {
    path: `subagents/${encodeURIComponent(subagentId)}/messages`,
    body: { text },
    what: "the message",
    refusals: MESSAGE_REFUSALS,
  }).pipe(
    Effect.flatMap(readDelivery),
    Effect.map(({ type }) => type),
  );

/**
 * Answers a Goal task's decision for the facts the person saw. A 409 `facts_changed` means the request
 * has newer facts: the person looks again before answering.
 */
export const answerDeveloperDecision = (
  httpClient: HttpClient.HttpClient,
  engineUrl: string,
  sessionId: string,
  {
    requestId,
    goalInstanceId,
    goalTaskId,
    factsSeq,
    specVersion,
    kind,
    choice,
  }: typeof ContextAgentCommand.cases.AnswerDeveloperDecision.Type,
): Effect.Effect<void, ContextAgentCommandError> =>
  Effect.asVoid(
    postSessionCommand(httpClient, engineUrl, sessionId, {
      path: `decisions/${encodeURIComponent(requestId)}`,
      body: {
        goalInstanceId,
        goalTaskId,
        factsSeq,
        answer: { type: specVersion ? kind : engineDecisionKind(kind), choice },
      },
      what: "the answer",
      refusals: DECISION_REFUSALS,
    }),
  );

/** Answers a board agent's tool call that waits for a person. */
export const answerToolApproval = (
  httpClient: HttpClient.HttpClient,
  engineUrl: string,
  sessionId: string,
  { approvalId, approved }: { readonly approvalId: string; readonly approved: boolean },
): Effect.Effect<void, ContextAgentCommandError> =>
  Effect.asVoid(
    postSessionCommand(httpClient, engineUrl, sessionId, {
      path: `approvals/${encodeURIComponent(approvalId)}`,
      body: { approved },
      what: "the answer",
      refusals: NOT_WAITING,
    }),
  );

/** What a person does to a Goal task or Goal orchestration, as `POST …/running-board` takes it. */
export const EngineRunningBoardCommand = JsonTaggedUnion({
  Approve: { goalTaskId: Schema.String },
  Cancel: { goalTaskId: Schema.String },
  Suspend: { goalTaskId: Schema.String },
  Resume: { goalTaskId: Schema.String },
  RestartOrchestration: {},
  RerunUnjudgedVerifications: {},
});
export type EngineRunningBoardCommand = typeof EngineRunningBoardCommand.Type;
const encodeRunningBoardCommand = Schema.encodeEffect(EngineRunningBoardCommand);
const goalTaskChange = () => "the Goal task change";
const nameOfRunningBoardCommand = EngineRunningBoardCommand.match({
  Approve: goalTaskChange,
  Cancel: goalTaskChange,
  Suspend: goalTaskChange,
  Resume: goalTaskChange,
  RestartOrchestration: () => "the restart",
  RerunUnjudgedVerifications: () => "the rerun of the unjudged verifications",
});

/** A change was applied, or stored for the Goal's planner; what restarts Goal orchestration always applies. */
const RunningBoardChange = Schema.Literals(["applied", "requested"]);
const applied = () => "applied" as const;
const readRunningBoardChange = readCommandAnswer(
  Schema.Union([
    readAs(
      Schema.Struct({ type: CaseName(RunningBoardChange) }),
      RunningBoardChange,
      ({ type }) => type,
    ),
    readAs(Schema.Struct({ restarted: Schema.Literal(true) }), RunningBoardChange, applied),
    readAs(Schema.Struct({ rerun: Schema.Literal(true) }), RunningBoardChange, applied),
  ]),
);

/**
 * Approves, cancels, suspends or resumes a Goal task, restarts Goal orchestration, or reruns verifications
 * that ended without a verdict. The Goal's planner reconciles a change to a running Goal task, which is
 * only `requested` until then.
 */
export const changeRunningBoard = (
  httpClient: HttpClient.HttpClient,
  engineUrl: string,
  sessionId: string,
  command: EngineRunningBoardCommand,
): Effect.Effect<typeof RunningBoardChange.Type, ContextAgentCommandError> =>
  encodeRunningBoardCommand(command).pipe(
    Effect.orDie,
    Effect.flatMap((body) =>
      postSessionCommand(httpClient, engineUrl, sessionId, {
        path: "running-board",
        body,
        what: nameOfRunningBoardCommand(command),
        refusals: NOT_WAITING,
      }),
    ),
    Effect.flatMap(readRunningBoardChange),
  );

/**
 * Approves a staged `ready` Plan, starting the Goal board and clearing `stageOnly`. The app answers
 * the approval alike when the board then could not start, so whether it runs is read after.
 */
export const startGoalBoard = (
  httpClient: HttpClient.HttpClient,
  engineUrl: string,
  sessionId: string,
  approval: ContextAgentGoalApproval,
  retry = false,
): Effect.Effect<void, ContextAgentCommandError> =>
  postSessionCommand(httpClient, engineUrl, sessionId, {
    path: retry ? "running-board" : "",
    body: retry ? { type: "Start", approval } : { type: "Move", move: "run", approval },
    what: "starting the board",
    refusals: START_REFUSALS,
  }).pipe(
    Effect.andThen(readRunningBoard(httpClient, engineUrl, sessionId)),
    Effect.flatMap((runningBoard) =>
      !EngineRead.$is("read")(runningBoard)
        ? Effect.fail(
            new ContextAgentCommandError({
              reason: "unreachable",
              message: "Could not read the Goal board after approval.",
            }),
          )
        : runningBoard.value.active && runningBoard.value.goalInstanceId !== approval.goalInstanceId
          ? Effect.fail(
              new ContextAgentCommandError({
                reason: "facts_changed",
                message: "Another Goal is running.",
              }),
            )
          : !runningBoard.value.active
            ? Effect.fail(
                new ContextAgentCommandError({
                  reason: "refused",
                  message:
                    "The context-agent engine approved the Plan but could not start its board.",
                }),
              )
            : Effect.void,
    ),
  );

const readOverlayStatus = readCommandAnswer(
  Schema.Struct({ overlayStatus: Schema.NullOr(ContextAgentWikiOverlayStatus) }),
);

/** Locks (`ApproveOverlay`) or reopens (`ReopenOverlay`) the Goal's wiki spec Overlay. */
export const changeWikiOverlay = (
  httpClient: HttpClient.HttpClient,
  engineUrl: string,
  sessionId: string,
  action: "ApproveOverlay" | "ReopenOverlay",
  approval: ContextAgentGoalApproval,
): Effect.Effect<ContextAgentWikiOverlayStatus | null, ContextAgentCommandError> =>
  postSessionCommand(httpClient, engineUrl, sessionId, {
    path: "wiki",
    body: {
      type: action,
      approval: { goalInstanceId: approval.goalInstanceId, specVersion: approval.specVersion },
    },
    what: action === "ApproveOverlay" ? "the spec approval" : "reopening the spec",
    refusals: WIKI_REFUSALS,
  }).pipe(
    Effect.flatMap(readOverlayStatus),
    Effect.map(({ overlayStatus }) => overlayStatus),
  );

const readResolution = readCommandAnswer(
  Schema.Struct({ resolution: ContextAgentDomainQuestionResolution }),
);

/** Records an answer to one of the Goal's Domain Questions; a blank note is left out. */
export const answerDomainQuestion = (
  httpClient: HttpClient.HttpClient,
  engineUrl: string,
  sessionId: string,
  {
    questionId,
    choiceId,
    note = "",
  }: { readonly questionId: string; readonly choiceId: string; readonly note?: string },
): Effect.Effect<ContextAgentDomainQuestionResolution, ContextAgentCommandError> =>
  postSessionCommand(httpClient, engineUrl, sessionId, {
    path: `questions/${encodeURIComponent(questionId)}`,
    body: { choiceId, note: note.trim() || undefined },
    what: "the question answer",
    refusals: QUESTION_REFUSALS,
  }).pipe(
    Effect.flatMap(readResolution),
    Effect.map(({ resolution }) => resolution),
  );
