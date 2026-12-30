/**
 * What a person does to a conversation's board, as commands to the context-agent app: messages to
 * its agents, answers it waits for, and changes of its cards, its loop and its spec.
 *
 * @module provider-context-agent/server/board/boardCommands
 */
import {
  ContextAgentCardAgentMessageDelivery,
  type ContextAgentCommand,
  ContextAgentCommandError,
  ContextAgentQuestionResolution,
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
import { engineDecisionKind, readKanban } from "./engineBoard.ts";

const MESSAGE_REFUSALS: CommandRefusals = {
  subagent_not_found: "agent_not_found",
  session_not_found: "agent_not_found",
  agent_finished: "agent_finished",
  empty_message: "empty_message",
};

/**
 * Refusals that say what a person answered no longer waits: the decision closed or moved to
 * another Goal, the card left the Plan or stopped waiting for approval, or the tool call was
 * answered or timed out.
 */
const NOT_WAITING: CommandRefusals = {
  ...Record.fromIterableWith(
    [
      "request_closed",
      "request_missing",
      "request_mismatch",
      "goal_superseded",
      "card_missing",
      "card_finished",
      "card_held",
      "card_not_held",
      "card_running",
      "card_not_waiting",
      "card_not_pending",
      "card_status_changed",
      "not_kanban",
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
  Schema.Struct({ type: CaseName(ContextAgentCardAgentMessageDelivery) }),
);

/** Sends a person's message to one of the conversation's agents. */
export const sendAgentMessage = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  sessionId: string,
  { subagentId, text }: { readonly subagentId: string; readonly text: string },
): Effect.Effect<ContextAgentCardAgentMessageDelivery, ContextAgentCommandError> =>
  postSessionCommand(httpClient, appUrl, sessionId, {
    path: `subagents/${encodeURIComponent(subagentId)}/messages`,
    body: { text },
    what: "the message",
    refusals: MESSAGE_REFUSALS,
  }).pipe(
    Effect.flatMap(readDelivery),
    Effect.map(({ type }) => type),
  );

/**
 * Answers a card's decision for the facts the person saw. A 409 `facts_changed` means the request
 * has newer facts: the person looks again before answering.
 */
export const answerDecision = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  sessionId: string,
  {
    requestId,
    goalInstanceId,
    cardId,
    factsSeq,
    kind,
    choice,
  }: typeof ContextAgentCommand.cases.AnswerDecision.Type,
): Effect.Effect<void, ContextAgentCommandError> =>
  Effect.asVoid(
    postSessionCommand(httpClient, appUrl, sessionId, {
      path: `decisions/${encodeURIComponent(requestId)}`,
      body: {
        goalInstanceId,
        cardId,
        factsSeq,
        answer: { type: engineDecisionKind(kind), choice },
      },
      what: "the answer",
      refusals: DECISION_REFUSALS,
    }),
  );

/** Answers a board agent's tool call that waits for a person. */
export const answerToolApproval = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  sessionId: string,
  { approvalId, approved }: { readonly approvalId: string; readonly approved: boolean },
): Effect.Effect<void, ContextAgentCommandError> =>
  Effect.asVoid(
    postSessionCommand(httpClient, appUrl, sessionId, {
      path: `approvals/${encodeURIComponent(approvalId)}`,
      body: { approved },
      what: "the answer",
      refusals: NOT_WAITING,
    }),
  );

/** What a person does to a card or the board's loop, as `POST …/kanban` takes it. */
export const EngineKanbanCommand = JsonTaggedUnion({
  Approve: { cardId: Schema.String },
  Cancel: { cardId: Schema.String },
  Hold: { cardId: Schema.String },
  Release: { cardId: Schema.String },
  RestartLoop: {},
  /** Runs the unjudged verifications again, under the name engine 0.11.4 takes. */
  RecheckOutcomes: {},
});
export type EngineKanbanCommand = typeof EngineKanbanCommand.Type;
const encodeKanbanCommand = Schema.encodeEffect(EngineKanbanCommand);
const cardChange = () => "the card change";
const nameOfKanbanCommand = EngineKanbanCommand.match({
  Approve: cardChange,
  Cancel: cardChange,
  Hold: cardChange,
  Release: cardChange,
  RestartLoop: () => "the restart",
  RecheckOutcomes: () => "the rerun of the unjudged verifications",
});

/** A change was applied, or stored for the Goal's planner; what runs the loop always applies. */
const KanbanChange = Schema.Literals(["applied", "requested"]);
const applied = () => "applied" as const;
const readKanbanChange = readCommandAnswer(
  Schema.Union([
    readAs(Schema.Struct({ type: CaseName(KanbanChange) }), KanbanChange, ({ type }) => type),
    readAs(Schema.Struct({ restarted: Schema.Literal(true) }), KanbanChange, applied),
    readAs(Schema.Struct({ rechecked: Schema.Literal(true) }), KanbanChange, applied),
  ]),
);

/**
 * Approves, cancels, holds or releases a card, restarts the board's loop, or reruns verifications
 * that ended without a verdict. The Goal's planner reconciles a change to a running card, which is
 * only `requested` until then.
 */
export const changeKanban = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  sessionId: string,
  command: EngineKanbanCommand,
): Effect.Effect<typeof KanbanChange.Type, ContextAgentCommandError> =>
  encodeKanbanCommand(command).pipe(
    Effect.orDie,
    Effect.flatMap((body) =>
      postSessionCommand(httpClient, appUrl, sessionId, {
        path: "kanban",
        body,
        what: nameOfKanbanCommand(command),
        refusals: NOT_WAITING,
      }),
    ),
    Effect.flatMap(readKanbanChange),
  );

/**
 * Approves a staged `ready` Plan, starting the Goal board and clearing `stageOnly`. The app answers
 * the approval alike when the board then could not start, so whether it runs is read after.
 */
export const startGoalBoard = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  sessionId: string,
): Effect.Effect<void, ContextAgentCommandError> =>
  postSessionCommand(httpClient, appUrl, sessionId, {
    path: "",
    body: { type: "Move", move: "run" },
    what: "starting the board",
    refusals: START_REFUSALS,
  }).pipe(
    Effect.andThen(readKanban(httpClient, appUrl, sessionId)),
    Effect.flatMap((kanban) =>
      EngineRead.$is("read")(kanban) && !kanban.value.active
        ? Effect.fail(
            new ContextAgentCommandError({
              reason: "refused",
              message: "The context-agent app approved the Plan but could not start its board.",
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
  appUrl: string,
  sessionId: string,
  action: "ApproveOverlay" | "ReopenOverlay",
): Effect.Effect<ContextAgentWikiOverlayStatus | null, ContextAgentCommandError> =>
  postSessionCommand(httpClient, appUrl, sessionId, {
    path: "wiki",
    body: { type: action },
    what: action === "ApproveOverlay" ? "the spec approval" : "reopening the spec",
    refusals: WIKI_REFUSALS,
  }).pipe(
    Effect.flatMap(readOverlayStatus),
    Effect.map(({ overlayStatus }) => overlayStatus),
  );

const readResolution = readCommandAnswer(
  Schema.Struct({ resolution: ContextAgentQuestionResolution }),
);

/** Records an answer to one of the Goal's Domain Questions; a blank note is left out. */
export const answerDomainQuestion = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  sessionId: string,
  {
    questionId,
    choiceId,
    note = "",
  }: { readonly questionId: string; readonly choiceId: string; readonly note?: string },
): Effect.Effect<ContextAgentQuestionResolution, ContextAgentCommandError> =>
  postSessionCommand(httpClient, appUrl, sessionId, {
    path: `questions/${encodeURIComponent(questionId)}`,
    body: { choiceId, note: note.trim() || undefined },
    what: "the question answer",
    refusals: QUESTION_REFUSALS,
  }).pipe(
    Effect.flatMap(readResolution),
    Effect.map(({ resolution }) => resolution),
  );
