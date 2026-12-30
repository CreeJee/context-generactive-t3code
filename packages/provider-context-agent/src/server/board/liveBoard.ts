/**
 * The boards of context-agent conversations and their agents' transcripts, as everyone who watches
 * them sees them. One event stream per conversation serves all its views, and a change reads again
 * only what its topic can affect.
 *
 * @module provider-context-agent/server/board/liveBoard
 */
import { ContextAgentDeveloperDecisionQuestion } from "@t3tools/contracts/contextAgentBoard";
import type {
  ContextAgentBoardAgent,
  ContextAgentBoardUpdate,
  ContextAgentGoalTaskAgentSnapshot,
  ContextAgentGoalTaskAgentUpdate,
  ContextAgentGoalBoard,
} from "@t3tools/contracts/contextAgentBoard";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as RcMap from "effect/RcMap";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import type * as HttpClient from "effect/http/HttpClient";

import { ALL_TOPICS, conversationChanges } from "../engineEvents.ts";
import { normalizeEngineUrl } from "../engineHttp.ts";
import { EngineRead } from "../engineSession.ts";
import { cutShort } from "../engineTranscript.ts";
import { followLiveState, readParts, shareLiveState, type LiveStateOptions } from "../liveState.ts";
import { followAgentRun, type LiveAgentRun } from "./agentRun.ts";
import {
  type EngineBoard,
  type EngineBoardAgent,
  type EngineRunningBoard,
  type EngineSessionGoalState,
  NOT_RUNNING,
  readAgentTranscript,
  readBoard,
  readBoardAgents,
  readBriefing,
  readDecisions,
  readRunningBoard,
  readQuestions,
  readSessionGoalState,
  readToolApprovals,
  readWiki,
} from "./engineBoard.ts";

/** The conversation a board belongs to, and where its app answers. */
export interface ContextAgentBoardTarget {
  readonly engineUrl: string;
  readonly sessionId: string;
}

/** One agent's conversation on a board, and how many of its newest messages a view shows. */
export interface ContextAgentGoalTaskAgentTarget extends ContextAgentBoardTarget {
  readonly subagentId: string;
  readonly limit: number;
}

export interface ContextAgentLiveBoardOptions extends LiveStateOptions {
  readonly reconnectDelay?: Duration.Input;
  /** How long a followed run's events gather before its agent's view goes out again. */
  readonly runFlushEvery?: Duration.Input;
}

/** What several reads answered, by part. */
type Answers<Readers> = {
  readonly [Part in keyof Readers]: Readers[Part] extends Effect.Effect<infer Answer>
    ? Answer
    : never;
};

/** Every part of a view before its first read. */
const unread = <Part extends string>(topics: Readonly<Record<Part, ReadonlyArray<string>>>) =>
  Record.map(topics, () => EngineRead.unread());

const isUnread = EngineRead.$is("unread");
const isUnknownSession = EngineRead.$is("unknownSession");
const valueOf = <A>(read: EngineRead<A>): A | undefined =>
  EngineRead.$is("read")(read) ? read.value : undefined;

const boardReaders = (
  httpClient: HttpClient.HttpClient,
  { engineUrl, sessionId }: ContextAgentBoardTarget,
) => ({
  agents: readBoardAgents(httpClient, engineUrl, sessionId),
  runningBoard: readRunningBoard(httpClient, engineUrl, sessionId),
  board: readBoard(httpClient, engineUrl, sessionId),
  goalState: readSessionGoalState(httpClient, engineUrl, sessionId),
  decisions: readDecisions(httpClient, engineUrl, sessionId),
  approvals: readToolApprovals(httpClient, engineUrl, sessionId),
  wiki: readWiki(httpClient, engineUrl, sessionId),
  questions: readQuestions(httpClient, engineUrl, sessionId),
  briefing: readBriefing(httpClient, engineUrl, sessionId),
});
type BoardReads = Answers<ReturnType<typeof boardReaders>>;

/** The app announces a change of the Goal, its Plan, its spec or its decisions as run state. */
const RUN_STATE = ["run-state"];
const BOARD_TOPICS = {
  agents: ["subagents"],
  runningBoard: RUN_STATE,
  board: RUN_STATE,
  goalState: RUN_STATE,
  decisions: RUN_STATE,
  approvals: ["subagent-approval-requests"],
  wiki: RUN_STATE,
  questions: RUN_STATE,
  briefing: RUN_STATE,
} satisfies Record<keyof BoardReads, ReadonlyArray<string>>;
const UNREAD_BOARD: BoardReads = unread(BOARD_TOPICS);

const agentReaders = (
  httpClient: HttpClient.HttpClient,
  { engineUrl, sessionId, subagentId, limit }: ContextAgentGoalTaskAgentTarget,
) => ({
  transcript: readAgentTranscript(httpClient, engineUrl, sessionId, subagentId, limit),
  board: readBoard(httpClient, engineUrl, sessionId),
});
type AgentReads = Answers<ReturnType<typeof agentReaders>>;

/** An agent's conversation changes as it saves steps and as it ends, its Goal task's title with the board. */
const AGENT_TOPICS = {
  transcript: ["subagents", "subagent-progress"],
  board: RUN_STATE,
} satisfies Record<keyof AgentReads, ReadonlyArray<string>>;
const UNREAD_AGENT: AgentReads = unread(AGENT_TOPICS);

const toBoardAgent = (
  { id, name, status, createdAt, updatedAt, board }: EngineBoardAgent,
  goalTasks: EngineBoard["goalTasks"] = [],
): ContextAgentBoardAgent => ({
  id,
  name,
  role: board.role,
  goalTaskId: board.goalTaskId,
  // The app's own title wins: a Goal task of an earlier Goal may share its id with a current Goal task.
  goalTaskTitle:
    board.goalTaskTitle === undefined
      ? (goalTasks.find((goalTask) => goalTask.id === board.goalTaskId)?.title ?? null)
      : board.goalTaskTitle,
  status,
  startedAt: createdAt,
  endedAt: status === "running" ? null : updatedAt,
});

/**
 * The Goal and its Plan as a board, with what Goal orchestration knows of each Goal task; null while the
 * conversation has neither a Goal nor a Plan. An orchestration not read yet reads as not running.
 */
const goalBoard = (
  { plan, expectedResults, goalTasks }: EngineBoard,
  runningBoard: EngineRunningBoard = NOT_RUNNING,
  goalState?: EngineSessionGoalState,
): ContextAgentGoalBoard | null => {
  const goal = goalState?.goal ?? null;
  if (plan === null && goal === null) return null;
  const {
    active,
    orchestration,
    plannerStalled,
    goalPaused,
    allGoalTasksSuspended,
    mergeSettings,
  } = runningBoard;
  const runningGoalTasks = new Map(
    runningBoard.goalTasks.map((goalTask) => [goalTask.goalTaskId, goalTask]),
  );
  return {
    goal,
    running: active,
    paused: goalPaused,
    orchestration: orchestration?.type ?? "healthy",
    plannerStalled,
    allGoalTasksSuspended,
    unverifiedCount:
      runningBoard.unverifiedGoalTasks.length +
      runningBoard.unverifiedExpectedResults.length +
      (runningBoard.unverifiedGoal === null ? 0 : 1),
    stageOnly: goalState?.stageOnly ?? false,
    planStatus: plan?.status ?? goalState?.planStatus ?? null,
    targetBranch: mergeSettings?.targetBranch ?? null,
    merge: mergeSettings?.merge ?? null,
    expectedResults,
    goalTasks: goalTasks.map((goalTask) => {
      const known = runningGoalTasks.get(goalTask.id);
      return {
        ...goalTask,
        failures: known?.failures ?? 0,
        pendingReason: known?.reason ?? null,
        commitSha: known?.commitSha ?? null,
      };
    }),
  };
};

/**
 * The board viewers see: null once the app no longer knows the conversation, none until its
 * agents were read. The agents are the running board's Goal's, or else the latest Goal's.
 */
const boardSnapshot =
  (sessionId: string) =>
  (reads: BoardReads): Option.Option<ContextAgentBoardUpdate> => {
    if (Object.values(reads).some(isUnknownSession)) return Option.some(null);
    const agents = valueOf(reads.agents);
    if (agents === undefined) return Option.none();
    const board = valueOf(reads.board);
    if (board === undefined)
      return Option.some({ sessionId, goalInstanceId: null, agents: [], board: null });
    const runningBoard = valueOf(reads.runningBoard);
    const decisions = valueOf(reads.decisions);
    const approvals = valueOf(reads.approvals);
    const ofWiki = valueOf(reads.wiki);
    const ofQuestions = valueOf(reads.questions);
    const ofBriefing = valueOf(reads.briefing);
    // Only the board identifies a staged Goal. An older engine can still show its
    // board, but does not supply a version that can authorize a change.
    const goalInstanceId =
      board?.goalInstanceId !== undefined
        ? board.goalInstanceId
        : (runningBoard?.goalInstanceId ??
          ofWiki?.goalInstanceId ??
          ofQuestions?.goalInstanceId ??
          ofBriefing?.goalInstanceId ??
          decisions?.[0]?.goalInstanceId ??
          agents.at(-1)?.board.goalInstanceId ??
          null);
    const currentRun =
      runningBoard?.active && runningBoard.goalInstanceId !== goalInstanceId
        ? undefined
        : runningBoard;
    const currentWiki = ofWiki?.goalInstanceId === goalInstanceId ? ofWiki : undefined;
    const approval =
      board?.approval?.goalInstanceId === goalInstanceId &&
      board.approval.specVersion === currentWiki?.specVersion
        ? board.approval
        : undefined;
    const goalState =
      board?.goalInstanceId === undefined
        ? valueOf(reads.goalState)
        : {
            goal: board.phase === "chat" ? null : (board.goal ?? null),
            stageOnly: board.phase === "planning" && board.stageOnly === true,
            planStatus: board.plan?.status ?? null,
          };
    const shown = board && goalBoard(board, currentRun, goalState);
    const goalAgents = agents.filter((agent) => agent.board.goalInstanceId === goalInstanceId);
    // Only the Goal's own agents' calls: a chat's helpers ask inside the prompt that runs them.
    const agentIds = new Set(goalAgents.map(({ id }) => id));
    return Option.some({
      sessionId,
      goalInstanceId,
      agents: goalAgents.map((agent) => toBoardAgent(agent, board?.goalTasks)),
      ...(board && {
        board: shown
          ? {
              ...shown,
              ...(currentRun === undefined && { runningUnknown: true }),
              ...(approval && currentRun && { approval }),
              ...(board.phase === "running" &&
                board.goal?.status === "active" &&
                shown.planStatus === "executing" &&
                currentRun?.active === false && { startPending: true }),
            }
          : null,
      }),
      ...(decisions && {
        decisions: decisions
          .filter((d) => d.goalInstanceId === goalInstanceId)
          .map((d) => {
            if (!ContextAgentDeveloperDecisionQuestion.guards.GoalMergeReview(d.question)) return d;
            return d.question.specVersion &&
              d.question.specVersion === approval?.specVersion &&
              ofBriefing?.goalInstanceId === goalInstanceId &&
              ofBriefing.briefing.specVersion === d.question.specVersion &&
              ofBriefing.briefing.canRelease &&
              ofBriefing.briefing.assumptions.length === d.question.assumptions &&
              ofQuestions?.goalInstanceId === goalInstanceId &&
              ofQuestions.specVersion === d.question.specVersion &&
              ofQuestions.questions.questions.filter((q) => q.answer === null).length ===
                d.question.unansweredDefaults
              ? d
              : { ...d, choices: [] };
          }),
      }),
      ...(approvals && {
        approvals: approvals.filter(({ subagentId }) => agentIds.has(subagentId)),
      }),
      ...(currentWiki && { wiki: { ...currentWiki.wiki, ...(approval && { approval }) } }),
      ...(ofQuestions?.goalInstanceId === goalInstanceId && { questions: ofQuestions.questions }),
      ...(ofBriefing?.goalInstanceId === goalInstanceId && { briefing: ofBriefing.briefing }),
    });
  };

/** One agent's saved conversation, and its run still going; null for an agent not on the board. */
type AgentView = {
  readonly saved: ContextAgentGoalTaskAgentSnapshot;
  readonly activeSubagentRunId: string | null;
} | null;

/**
 * Null once the app does not know the conversation or the agent, or the agent is not the board's;
 * none until its conversation was read.
 */
const agentView =
  (sessionId: string) =>
  ({ transcript, board }: AgentReads): Option.Option<AgentView> => {
    if (isUnknownSession(transcript) || isUnknownSession(board)) return Option.some(null);
    const page = valueOf(transcript);
    if (page === undefined) return Option.none();
    const { subagent, messages, older, activeRun } = page;
    if (subagent === null) return Option.some(null);
    return Option.some({
      saved: {
        sessionId,
        agent: toBoardAgent(subagent, valueOf(board)?.goalTasks),
        messages,
        hasOlder: older !== null,
      },
      activeSubagentRunId: activeRun?.runId ?? null,
    });
  };

/**
 * The view with the steps of its running run that are not saved yet after the saved messages. A
 * saved step has the id of the message the run wrote for it and replaces it; a step with neither
 * text nor calls yet shows nothing.
 */
const withLiveRun =
  (limit: number) =>
  (view: AgentView, run: Option.Option<LiveAgentRun>): ContextAgentGoalTaskAgentUpdate => {
    if (view === null) return null;
    const { saved, activeSubagentRunId } = view;
    if (Option.isNone(run) || run.value.subagentRunId !== activeSubagentRunId) return saved;
    const savedIds = new Set(saved.messages.map(({ id }) => id));
    const messages = [
      ...saved.messages,
      ...run.value.messages
        .filter(({ id, text, tools }) => !savedIds.has(id) && (text !== "" || tools.length > 0))
        .map((message) => ({ ...message, text: cutShort(message.text) })),
    ];
    return {
      ...saved,
      messages: messages.slice(-limit),
      hasOlder: saved.hasOlder || messages.length > limit,
    };
  };

/**
 * One conversation's changed topics for all its views, while the scope is open. A view that starts
 * after the stream opened missed that, and is told that anything may have changed.
 */
const shareChanges = Effect.fn("ContextAgentLiveBoard.shareChanges")(function* (
  source: Stream.Stream<string>,
): Effect.fn.Return<Stream.Stream<string>, never, Scope.Scope> {
  const topics = yield* PubSub.unbounded<string>();
  const opened = yield* Ref.make(false);
  yield* source.pipe(
    Stream.runForEach((topic) =>
      Effect.andThen(Ref.set(opened, true), PubSub.publish(topics, topic)),
    ),
    Effect.forkScoped,
  );
  return Stream.unwrap(
    Effect.gen(function* () {
      const later = Stream.fromSubscription(yield* PubSub.subscribe(topics));
      return (yield* Ref.get(opened)) ? Stream.concat(Stream.make(ALL_TOPICS), later) : later;
    }),
  );
});

export interface ContextAgentLiveBoard {
  /** The conversation's board, now and after each change; null when the app does not know it. */
  readonly subscribe: (target: ContextAgentBoardTarget) => Stream.Stream<ContextAgentBoardUpdate>;
  /**
   * Reads the board's decisions again for its viewers, as after a change: an answer refused for
   * older facts means the board shows old ones. Nothing happens while nobody views the board.
   */
  readonly refreshGoal: (target: ContextAgentBoardTarget) => Effect.Effect<void>;
  readonly refreshDecisions: (target: ContextAgentBoardTarget) => Effect.Effect<void>;
  /**
   * One board agent's newest messages, now and as it works; null when the app does not know the
   * conversation or the agent.
   */
  readonly subscribeAgent: (
    target: ContextAgentGoalTaskAgentTarget,
  ) => Stream.Stream<ContextAgentGoalTaskAgentUpdate>;
}

const boardKey = ({ engineUrl, sessionId }: ContextAgentBoardTarget): ContextAgentBoardTarget => ({
  engineUrl: normalizeEngineUrl(engineUrl),
  sessionId,
});

/**
 * Board and agent feeds shared by every viewer of a conversation; each closes when its last viewer
 * leaves, and the conversation's event stream when its last feed does.
 */
export const makeContextAgentLiveBoard = Effect.fn("makeContextAgentLiveBoard")(function* (
  httpClient: HttpClient.HttpClient,
  options: ContextAgentLiveBoardOptions = {},
) {
  const { reconnectDelay, runFlushEvery } = options;
  const conversations = yield* RcMap.make({
    lookup: ({ engineUrl, sessionId }: ContextAgentBoardTarget) =>
      shareChanges(conversationChanges(httpClient, engineUrl, sessionId, reconnectDelay)),
  });

  const boards = yield* shareLiveState(
    Effect.fn("ContextAgentLiveBoard.followBoard")(function* (target: ContextAgentBoardTarget) {
      const readers = boardReaders(httpClient, target);
      return yield* followLiveState(
        {
          topics: BOARD_TOPICS,
          changes: yield* RcMap.get(conversations, target),
          initial: UNREAD_BOARD,
          read: (parts, reads) =>
            readParts(readers, parts, reads).pipe(
              Effect.map((next) => ({
                ...next,
                agents: isUnread(next.agents) ? reads.agents : next.agents,
              })),
            ),
          shown: boardSnapshot(target.sessionId),
        },
        options,
      );
    }),
    options,
  );

  const agents = yield* shareLiveState(
    Effect.fn("ContextAgentLiveBoard.followAgent")(function* (
      target: ContextAgentGoalTaskAgentTarget,
    ) {
      const readers = agentReaders(httpClient, target);
      const { values, refresh } = yield* followLiveState(
        {
          topics: AGENT_TOPICS,
          changes: yield* RcMap.get(conversations, boardKey(target)),
          initial: UNREAD_AGENT,
          read: (parts, reads) => readParts(readers, parts, reads, isUnread),
          shown: agentView(target.sessionId),
        },
        options,
      );
      // A run that ended or gave way to another is dropped.
      const liveRun = values.pipe(
        Stream.map((view) => view?.activeSubagentRunId ?? null),
        Stream.changes,
        Stream.switchMap((subagentRunId) => {
          const none = Stream.succeed(Option.none<LiveAgentRun>());
          if (subagentRunId === null) return none;
          const run = followAgentRun(
            httpClient,
            { ...target, subagentRunId },
            {
              ...(runFlushEvery !== undefined && { flushEvery: runFlushEvery }),
              ...(reconnectDelay !== undefined && { reconnectDelay }),
            },
          );
          return Stream.concat(none, Stream.map(run, Option.some));
        }),
      );
      return {
        values: yield* Stream.zipLatestWith(values, liveRun, withLiveRun(target.limit)).pipe(
          Stream.changes,
          Stream.broadcast({ capacity: "unbounded", replay: 1 }),
        ),
        refresh,
      };
    }),
    options,
  );

  return {
    subscribe: (target) => boards.subscribe(boardKey(target)),
    refreshDecisions: (target) => boards.refresh(boardKey(target), ["decisions"]),
    refreshGoal: (target) =>
      boards.refresh(boardKey(target), [
        "decisions",
        "board",
        "runningBoard",
        "goalState",
        "wiki",
        "questions",
        "briefing",
      ]),
    subscribeAgent: (target) =>
      agents.subscribe({
        ...boardKey(target),
        subagentId: target.subagentId,
        limit: target.limit,
      }),
  } satisfies ContextAgentLiveBoard;
});
