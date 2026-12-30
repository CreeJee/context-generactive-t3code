import {
  type ContextAgentBoardUpdate,
  type ContextAgentGoalApproval,
  type ContextAgentGoalTaskAgentUpdate,
  type ContextAgentGoalTaskDetailsResult,
  ContextAgentCommandError,
  type ContextAgentCommandInput,
  ContextAgentCommandResult,
  type ContextAgentReadGoalTaskInput,
  ContextAgentReadError,
  type ContextAgentSubscribeGoalTaskAgentInput,
} from "@t3tools/contracts/contextAgentBoard";
import type { OrchestrationV2ProviderThread } from "@t3tools/contracts/orchestrationV2";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  answerDeveloperDecision,
  answerDomainQuestion,
  answerToolApproval,
  changeRunningBoard,
  changeWikiOverlay,
  ContextAgentEngine,
  ContextAgentDriver,
  EngineRunningBoardCommand,
  makeContextAgentLiveBoard,
  readGoalTaskDetails,
  sendAgentMessage,
  startGoalBoard,
  type ContextAgentBoardTarget,
} from "@t3tools/provider-context-agent/server";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import {
  contextAgentEngineUrlOf,
  FollowedContextAgentEngine,
  followContextAgentEngine,
} from "./ContextAgentAccounts.ts";

/**
 * The context-agent board of a thread: the engine conversation the thread runs as, followed while
 * anyone views it. Only the engine knows the board; nothing here is persisted.
 */
export class ContextAgentBoard extends Context.Service<
  ContextAgentBoard,
  {
    readonly subscribe: (threadId: ThreadId) => Stream.Stream<ContextAgentBoardUpdate>;
    /** One board agent's newest `limit` messages, now and as it works. */
    readonly subscribeAgent: (
      input: ContextAgentSubscribeGoalTaskAgentInput,
    ) => Stream.Stream<ContextAgentGoalTaskAgentUpdate>;
    /** Carries out a client's command on the thread's board, in the engine. */
    readonly command: (
      input: ContextAgentCommandInput,
    ) => Effect.Effect<ContextAgentCommandResult, ContextAgentCommandError>;
    /** One Goal task's details and folder, read when a person opens the Goal task. */
    readonly readGoalTask: (
      input: ContextAgentReadGoalTaskInput,
    ) => Effect.Effect<ContextAgentGoalTaskDetailsResult, ContextAgentReadError>;
  }
>()("ca-desktop/contextAgent/ContextAgentBoard") {}

/** A thread that has not started its context-agent session yet is looked up again this often. */
const LOOKUP_INTERVAL = "5 seconds";

/** An engine conversation, and the provider instance whose app runs it. */
export interface ContextAgentConversation {
  readonly providerInstanceId: ProviderInstanceId;
  readonly sessionId: string;
}

/**
 * The engine conversation a thread runs as: the context-agent provider thread's native id, the
 * most recently run one when the thread has several, and the instance it ran on.
 */
export function contextAgentConversation(
  providerThreads: ReadonlyArray<OrchestrationV2ProviderThread>,
): Option.Option<ContextAgentConversation> {
  const latest = providerThreads
    .filter(
      (thread) =>
        thread.driver === ContextAgentDriver.driverKind && thread.nativeThreadRef?.nativeId != null,
    )
    .toSorted((left, right) => (right.lastRunOrdinal ?? 0) - (left.lastRunOrdinal ?? 0))[0];
  const sessionId = latest?.nativeThreadRef?.nativeId;
  if (latest === undefined || sessionId == null) return Option.none();
  return Option.some({ providerInstanceId: latest.providerInstanceId, sessionId });
}

const sameConversation = (
  left: Option.Option<ContextAgentConversation>,
  right: Option.Option<ContextAgentConversation>,
) =>
  Option.isNone(left)
    ? Option.isNone(right)
    : Option.isSome(right) &&
      left.value.providerInstanceId === right.value.providerInstanceId &&
      left.value.sessionId === right.value.sessionId;

const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const app = yield* ContextAgentEngine;
  const httpClient = yield* HttpClient.HttpClient;
  const feeds = yield* makeContextAgentLiveBoard(httpClient);

  const lookup = Effect.fn("ContextAgentBoard.lookup")(function* (threadId: ThreadId) {
    const records = yield* orchestrator.getThreadRecords(threadId, ["providerThreads"]);
    return contextAgentConversation(records.providerThreads);
  });

  const conversation = (threadId: ThreadId) =>
    lookup(threadId).pipe(
      Effect.tapCause((cause) =>
        Effect.logDebug("Context-agent board lookup failed", { threadId, cause }),
      ),
      Effect.orElseSucceed(Option.none<ContextAgentConversation>),
    );

  /**
   * A new thread has no session until its first run, so it is looked up until it has one; then
   * its app is followed to wherever it answers. Without the app there is no board to show.
   */
  const follow = <A>(
    threadId: ThreadId,
    view: (found: ContextAgentBoardTarget) => Stream.Stream<A>,
  ): Stream.Stream<A | null> =>
    Stream.fromEffect(conversation(threadId)).pipe(
      Stream.repeat(Schedule.spaced(LOOKUP_INTERVAL)),
      Stream.takeUntil(Option.isSome),
      Stream.changesWith(sameConversation),
      Stream.switchMap(
        Option.match({
          onNone: () => Stream.succeed(null),
          onSome: ({ providerInstanceId, sessionId }) =>
            followContextAgentEngine(app, providerInstanceId).pipe(
              Stream.switchMap(
                FollowedContextAgentEngine.$match({
                  UnknownInstance: () => Stream.succeed(null),
                  Unreachable: () => Stream.succeed(null),
                  Answering: ({ url }) => view({ engineUrl: url, sessionId }),
                }),
              ),
            ),
        }),
      ),
    );

  /** Where the thread's conversation is: its session in the app it runs on, started if need be. */
  const target = Effect.fn("ContextAgentBoard.target")(function* (found: ContextAgentConversation) {
    const engineUrl = yield* contextAgentEngineUrlOf(app, found.providerInstanceId);
    return { engineUrl, sessionId: found.sessionId } satisfies ContextAgentBoardTarget;
  });

  const command = Effect.fn("ContextAgentBoard.command")(function* ({
    threadId,
    command,
  }: ContextAgentCommandInput) {
    const found = yield* conversation(threadId);
    if (Option.isNone(found)) {
      return yield* new ContextAgentCommandError({
        reason: "unknown_thread",
        message: "This thread does not run on context-agent yet.",
      });
    }
    const board = yield* target(found.value).pipe(
      Effect.mapError(
        (missing) =>
          new ContextAgentCommandError({ reason: "unreachable", message: missing.message }),
      ),
    );
    const { engineUrl, sessionId } = board;
    const results = ContextAgentCommandResult.cases;
    const runningBoard = EngineRunningBoardCommand.cases;
    const change = (runningBoardCommand: EngineRunningBoardCommand) =>
      changeRunningBoard(httpClient, engineUrl, sessionId, runningBoardCommand);
    const changeOverlay = (
      overlayCommand: "ApproveOverlay" | "ReopenOverlay",
      approval: ContextAgentGoalApproval,
    ) =>
      Effect.map(
        changeWikiOverlay(httpClient, engineUrl, sessionId, overlayCommand, approval).pipe(
          Effect.ensuring(feeds.refreshGoal(board)),
        ),
        (overlayStatus) => results.WikiOverlayChanged.make({ overlayStatus }),
      );
    return yield* Match.valueTags(command, {
      SendGoalTaskAgentMessage: (message) =>
        Effect.map(sendAgentMessage(httpClient, engineUrl, sessionId, message), (delivery) =>
          results.GoalTaskAgentMessageSent.make({ delivery }),
        ),
      AnswerDeveloperDecision: (answer) =>
        answerDeveloperDecision(httpClient, engineUrl, sessionId, answer).pipe(
          Effect.as(results.DeveloperDecisionAnswered.make({})),
          // The person answered facts older than the request's: the viewers see the new ones.
          Effect.tapError((error) =>
            Effect.when(
              answer.kind === "GoalMergeReview"
                ? feeds.refreshGoal(board)
                : feeds.refreshDecisions(board),
              Effect.succeed(error.reason === "facts_changed"),
            ),
          ),
        ),
      ApproveGoalTask: ({ goalTaskId }) =>
        Effect.as(
          change(runningBoard.Approve.make({ goalTaskId })),
          results.GoalTaskApproved.make({}),
        ),
      CancelGoalTask: ({ goalTaskId }) =>
        Effect.map(change(runningBoard.Cancel.make({ goalTaskId })), (answer) =>
          results.GoalTaskCancelled.make({ requested: answer === "requested" }),
        ),
      AnswerApproval: (answer) =>
        Effect.as(
          answerToolApproval(httpClient, engineUrl, sessionId, answer),
          results.ApprovalAnswered.make({}),
        ),
      RestartOrchestration: () =>
        Effect.as(
          change(runningBoard.RestartOrchestration.make({})),
          results.OrchestrationRestarted.make({}),
        ),
      RetryVerification: () =>
        Effect.as(
          change(runningBoard.RerunUnjudgedVerifications.make({})),
          results.VerificationRetryRequested.make({}),
        ),
      SuspendGoalTask: ({ goalTaskId }) =>
        Effect.as(
          change(runningBoard.Suspend.make({ goalTaskId })),
          results.GoalTaskSuspensionChanged.make({ suspended: true }),
        ),
      ResumeGoalTask: ({ goalTaskId }) =>
        Effect.as(
          change(runningBoard.Resume.make({ goalTaskId })),
          results.GoalTaskSuspensionChanged.make({ suspended: false }),
        ),
      StartBoard: ({ approval, retry }) =>
        startGoalBoard(httpClient, engineUrl, sessionId, approval, retry).pipe(
          Effect.as(results.BoardStarted.make({})),
          Effect.ensuring(feeds.refreshGoal(board)),
        ),
      ApproveWikiOverlay: ({ approval }) => changeOverlay("ApproveOverlay", approval),
      ReopenWikiOverlay: ({ approval }) => changeOverlay("ReopenOverlay", approval),
      AnswerDomainQuestion: (input) =>
        Effect.map(answerDomainQuestion(httpClient, engineUrl, sessionId, input), (resolution) =>
          results.DomainQuestionAnswered.make({ resolution }),
        ),
    });
  });

  const readGoalTask = Effect.fn("ContextAgentBoard.readGoalTask")(function* ({
    threadId,
    goalTaskId,
  }: ContextAgentReadGoalTaskInput) {
    const found = yield* conversation(threadId);
    if (Option.isNone(found)) return null;
    const board = yield* target(found.value).pipe(
      Effect.mapError((missing) => new ContextAgentReadError({ message: missing.message })),
    );
    return yield* readGoalTaskDetails(httpClient, board.engineUrl, board.sessionId, goalTaskId);
  });

  return ContextAgentBoard.of({
    subscribe: (threadId) => follow(threadId, feeds.subscribe),
    subscribeAgent: ({ threadId, subagentId, limit }) =>
      follow(threadId, (found) => feeds.subscribeAgent({ ...found, subagentId, limit })),
    command,
    readGoalTask,
  });
});

export const layer = Layer.effect(ContextAgentBoard, make);
