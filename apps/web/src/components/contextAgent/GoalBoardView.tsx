import {
  asksGoalMergeReview,
  type BoardNotice,
  boardNotices,
  goalTaskSuspensionAnswer,
  goalTaskPlanLines,
  goalTaskPendingText,
  decisionsWithoutGoalTask,
} from "@t3tools/client-runtime/context-agent-board-content";
import {
  GOAL_TASK_GROUP_LABELS,
  type GoalTaskGroup,
  canToggleGoalTaskSuspension,
  GOAL_TASK_PENDING_REASON_LABELS,
  goalTaskAgentRoleLabel,
  goalTaskAgentTitle,
  goalTaskCurrentAgent,
  GOAL_BOARD_STATE_LABELS,
  goalBoardState,
  groupGoalTasks,
  EXPECTED_RESULT_STATE_LABELS,
} from "@t3tools/client-runtime/context-agent-board-presentation";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type {
  ContextAgentBoardAgent,
  ContextAgentGoalTask,
  ContextAgentBoardExpectedResult,
  ContextAgentGoalTaskStatus,
  ContextAgentDeveloperDecision,
  ContextAgentGoalBoard,
  ContextAgentExpectedResultState,
} from "@t3tools/contracts/contextAgentBoard";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, useMessages } from "gt-react";
import {
  BanIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleDotIcon,
  CircleXIcon,
  ClockIcon,
  type LucideIcon,
  MessageCircleQuestionIcon,
  PauseIcon,
  ShieldCheckIcon,
  TargetIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import { cn } from "~/lib/utils";
import { useRightPanelStore } from "../../rightPanelStore";
import { contextAgentBoardEnvironment } from "../../state/contextAgentBoard";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { threadRelationshipStatusLabel } from "../chat/ThreadRelationshipIcon";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { InlineButton } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { BoardAnswers, type GoalBoardAccess, InlineBoardAnswer } from "./GoalBoardAnswers";
import { GoalMergeBriefingSection } from "./GoalBoardBriefing";
import { GoalBoardFold } from "./GoalBoardFold";
import { QuestionsSection } from "./GoalBoardQuestions";
import { GoalTaskApprovalPrompt, DecisionPrompt, WaitingSection } from "./GoalBoardWaits";
import { WikiSection } from "./GoalBoardWiki";

/** A statement longer than this starts folded to a few lines. */
const LONG_STATEMENT = 280;

const GOAL_TASK_STATUS_ICONS = {
  backlog: CircleDashedIcon,
  ready: CircleDashedIcon,
  in_progress: CircleDotIcon,
  verify: ShieldCheckIcon,
  developer_decision: MessageCircleQuestionIcon,
  done: CircleCheckIcon,
  blocked: BanIcon,
} satisfies Record<ContextAgentGoalTaskStatus, LucideIcon>;

const EXPECTED_RESULT_STATE_ICONS = {
  unplanned: CircleDashedIcon,
  in_progress: CircleDotIcon,
  awaiting_verification: ClockIcon,
  met: CircleCheckIcon,
  not_met: CircleXIcon,
} satisfies Record<ContextAgentExpectedResultState, LucideIcon>;

const NOTICE_ICONS = {
  paused: PauseIcon,
  orchestration: TriangleAlertIcon,
  planner: TriangleAlertIcon,
  all_goal_tasks_suspended: TriangleAlertIcon,
  unverified: TriangleAlertIcon,
  merge: PullRequestGlyph.merged,
} satisfies Record<BoardNotice["kind"], LucideIcon>;

interface BoardContext extends GoalBoardAccess {
  readonly board: ContextAgentGoalBoard;
  readonly agents: ReadonlyArray<ContextAgentBoardAgent>;
  readonly decisions: ReadonlyArray<ContextAgentDeveloperDecision>;
}

function PanelMessage({ children }: { readonly children: ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
      {children}
    </div>
  );
}

function GoalStatement({ statement }: { readonly statement: string }) {
  const gt = useGT();
  const long = statement.length > LONG_STATEMENT;
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col items-start gap-0.5">
      <p
        className={cn(
          "whitespace-pre-wrap wrap-anywhere text-sm text-foreground/90",
          long && !open && "line-clamp-4",
        )}
      >
        {statement}
      </p>
      {long ? (
        <InlineButton tone="muted" onClick={() => setOpen(!open)}>
          {open ? gt`Show less` : gt`Show more`}
        </InlineButton>
      ) : null}
    </div>
  );
}

function GoalHeader({ board }: { readonly board: ContextAgentGoalBoard }) {
  const gt = useGT();
  const m = useMessages();
  const state = goalBoardState(board);
  return (
    <header className="flex shrink-0 flex-col gap-1.5 border-b border-border/60 px-3 py-2.5">
      <div className="flex items-center gap-2">
        <TargetIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
          {gt({ context: "heading of a context-agent Goal's board" })`Goal`}
        </h2>
        <span
          className={cn(
            "shrink-0 text-xs",
            state === "stopped" ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {m(GOAL_BOARD_STATE_LABELS[state])}
        </span>
      </div>
      {board.goal === null ? null : <GoalStatement statement={board.goal.statement} />}
      {board.targetBranch === null ? null : (
        <p className="truncate text-xs text-muted-foreground">
          {gt`Merges into ${{ branch: board.targetBranch }}`}
        </p>
      )}
    </header>
  );
}

/** What the Goal's orchestration, its planner and the Goal's merge need a person to know. */
function BoardNotices(props: BoardContext) {
  const gt = useGT();
  const m = useMessages();
  const notices = boardNotices(props.board);
  if (notices.length === 0) return null;
  return (
    <ul className="flex flex-col gap-1.5 px-3 pt-2.5">
      {notices.map((notice) => {
        const Icon = NOTICE_ICONS[notice.kind];
        return (
          <li
            key={notice.kind}
            className="flex min-w-0 items-start gap-2 text-xs text-muted-foreground"
          >
            <Icon
              aria-hidden
              className={cn("mt-px size-3.5 shrink-0", notice.warning && "text-warning-foreground")}
            />
            <div className="min-w-0 flex-1">
              <span>{m(notice.text)}</span>
              {notice.answer === null ? null : (
                <InlineBoardAnswer {...props} answer={notice.answer} />
              )}
              {notice.pullRequestUrl === null ? null : (
                <>
                  {" · "}
                  <a
                    href={notice.pullRequestUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="text-foreground underline-offset-2 hover:underline"
                  >
                    {gt`Open the pull request`}
                  </a>
                </>
              )}
              {notice.note === null ? null : (
                <p className="mt-0.5 whitespace-pre-wrap wrap-anywhere">{notice.note}</p>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function ExpectedResultRow({
  expectedResult,
}: {
  readonly expectedResult: ContextAgentBoardExpectedResult;
}) {
  const m = useMessages();
  const Icon = EXPECTED_RESULT_STATE_ICONS[expectedResult.state];
  return (
    <li className="flex min-w-0 items-start gap-2">
      <Icon
        aria-hidden
        className={cn(
          "mt-0.5 size-3.5 shrink-0 text-muted-foreground",
          expectedResult.state === "met" && "text-success-foreground",
          expectedResult.state === "not_met" && "text-destructive",
        )}
      />
      <div className="min-w-0 flex-1">
        <p className="wrap-anywhere text-sm text-foreground/90">
          <span className="me-1.5 font-mono text-2xs text-muted-foreground">
            {expectedResult.id}
          </span>
          {expectedResult.text}
        </p>
        <p className="text-xs text-muted-foreground">
          {m(EXPECTED_RESULT_STATE_LABELS[expectedResult.state])}
          {expectedResult.summary === null ? null : `: ${expectedResult.summary}`}
        </p>
      </div>
    </li>
  );
}

function SectionHeading({ id, children }: { readonly id: string; readonly children: ReactNode }) {
  return (
    <h3 id={id} className="px-3 pb-1 text-2xs font-medium text-muted-foreground select-none">
      {children}
    </h3>
  );
}

/** One Goal task's details and folder, read when the Goal task is opened. */
function GoalTaskContract(props: BoardContext & { readonly goalTaskId: string }) {
  const gt = useGT();
  const query = useEnvironmentQuery(
    contextAgentBoardEnvironment.goalTask({
      environmentId: props.environmentId,
      input: { threadId: props.threadId, goalTaskId: props.goalTaskId },
    }),
  );
  if (!query.isSuccess) {
    return query.error === null ? (
      <p className="flex items-center gap-1.5 text-muted-foreground">
        <Spinner size="xs" />
        <T>Loading the Goal task…</T>
      </p>
    ) : (
      <p className="text-destructive">
        <T>Could not load the Goal task's details.</T>
      </p>
    );
  }
  const details = query.data;
  if (details === null) return null;
  return (
    <>
      {details.description.trim() === "" ? null : (
        <p className="whitespace-pre-wrap wrap-anywhere text-foreground/85">
          {details.description}
        </p>
      )}
      {details.acceptanceCriteria.length === 0 ? null : (
        <div>
          <p className="font-medium text-muted-foreground">{gt`Acceptance criteria`}</p>
          <ul className="ms-4 list-disc text-foreground/85">
            {details.acceptanceCriteria.map((criterion, index) => (
              // oxlint-disable-next-line react/no-array-index-key -- criteria have no identity besides position
              <li key={index} className="wrap-anywhere">
                {criterion}
              </li>
            ))}
          </ul>
        </div>
      )}
      {details.folder === null ? null : (
        <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-muted-foreground">
          <dt>{gt`Folder`}</dt>
          <dd className="min-w-0 font-mono break-all">{details.folder.path}</dd>
          {details.folder.branch === null ? null : (
            <>
              <dt>{gt`Branch`}</dt>
              <dd className="min-w-0 font-mono break-all">{details.folder.branch}</dd>
            </>
          )}
        </dl>
      )}
    </>
  );
}

function GoalTaskDetails(props: BoardContext & { readonly goalTask: ContextAgentGoalTask }) {
  const { goalTask, board } = props;
  const gt = useGT();
  const m = useMessages();
  const agent = goalTaskCurrentAgent(goalTask, props.agents);
  return (
    <div
      id={`context-agent-goal-task-${goalTask.id}`}
      className="ms-8 me-2 mb-2 flex flex-col gap-2 text-xs"
    >
      {goalTask.pendingReason === null ? null : (
        <div className="flex flex-col gap-0.5">
          <p className="font-medium text-foreground/85">
            {goalTaskPendingText(goalTask.pendingReason, m)}
          </p>
          {goalTask.pendingReason.note === null ? null : (
            <p className="whitespace-pre-wrap wrap-anywhere border-s-2 border-border ps-2 text-muted-foreground">
              {goalTask.pendingReason.note}
            </p>
          )}
        </div>
      )}
      {goalTask.failures === 0 ? null : (
        <p className="text-muted-foreground">{gt`Failed attempts: ${{ count: goalTask.failures }}`}</p>
      )}
      {agent === null ? null : (
        <p className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
          <span className="truncate">
            {goalTaskAgentRoleLabel(agent.role, m)} ·{" "}
            {threadRelationshipStatusLabel(agent.status, m)}
          </span>
          <InlineButton
            onClick={() =>
              useRightPanelStore
                .getState()
                .openContextAgent(scopeThreadRef(props.environmentId, props.threadId), {
                  subagentId: agent.id,
                  title: goalTaskAgentTitle(agent, m),
                })
            }
          >
            {gt({ context: "opens a context-agent Goal task agent's conversation" })`Open agent`}
          </InlineButton>
        </p>
      )}
      {goalTaskPlanLines(board, goalTask, m).map((line) => (
        <p key={line} className="text-muted-foreground">
          {line}
        </p>
      ))}
      {canToggleGoalTaskSuspension(board, goalTask) ? (
        <BoardAnswers {...props} answers={[goalTaskSuspensionAnswer(goalTask)]} />
      ) : null}
      <GoalTaskContract {...props} goalTaskId={goalTask.id} />
    </div>
  );
}

function GoalTaskRow(props: BoardContext & { readonly goalTask: ContextAgentGoalTask }) {
  const { goalTask } = props;
  const gt = useGT();
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const Icon = GOAL_TASK_STATUS_ICONS[goalTask.status];
  const working = props.agents.some(
    (agent) => agent.goalTaskId === goalTask.id && agent.status === "running",
  );
  const decision = props.decisions.find((open) => open.goalTaskId === goalTask.id) ?? null;
  return (
    <li className="flex min-w-0 flex-col">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? `context-agent-goal-task-${goalTask.id}` : undefined}
        onClick={() => setOpen(!open)}
        className="flex min-h-8 w-full min-w-0 items-center gap-2 rounded-lg px-2.5 py-1 text-left outline-none hover:bg-black/[0.035] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset dark:hover:bg-white/[0.08]"
      >
        {working ? (
          <Spinner size="xs" className="shrink-0" role="presentation" aria-hidden />
        ) : (
          <Icon
            aria-hidden
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground",
              goalTask.status === "done" && "text-success-foreground",
              goalTask.status === "blocked" && "text-destructive",
            )}
          />
        )}
        <span className="shrink-0 font-mono text-2xs tabular-nums text-muted-foreground">
          #{goalTask.number}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm text-foreground/90">{goalTask.title}</span>
        {goalTask.suspended ? (
          <span className="shrink-0 text-2xs text-muted-foreground">
            {gt({ context: "a suspended context-agent Goal task" })`Suspended`}
          </span>
        ) : null}
        {goalTask.pendingReason === null ? null : (
          <span className="shrink-0 text-2xs text-warning-foreground">
            {m(GOAL_TASK_PENDING_REASON_LABELS[goalTask.pendingReason.reason])}
          </span>
        )}
      </button>
      {decision === null && goalTask.approval === null ? null : (
        // What waits for a person shows without opening the Goal task.
        <div className="ms-8 me-2 mb-2 flex flex-col gap-2 text-xs">
          {decision === null ? null : <DecisionPrompt {...props} decision={decision} />}
          {goalTask.approval === null ? null : <GoalTaskApprovalPrompt {...props} />}
        </div>
      )}
      {open ? <GoalTaskDetails {...props} /> : null}
    </li>
  );
}

function GoalTaskGroupSection(props: BoardContext & { readonly group: GoalTaskGroup }) {
  const { group } = props;
  const m = useMessages();
  const label = m(GOAL_TASK_GROUP_LABELS[group.key]);
  return (
    <section aria-label={label} data-goal-task-group={group.key} className="flex flex-col">
      <GoalBoardFold
        label={label}
        count={group.goalTasks.length}
        // Finished Goal tasks matter least once the board runs; their group starts folded.
        startsOpen={group.key !== "done"}
      >
        <ul className="flex flex-col">
          {group.goalTasks.map((goalTask) => (
            <GoalTaskRow key={goalTask.id} {...props} goalTask={goalTask} />
          ))}
        </ul>
      </GoalBoardFold>
    </section>
  );
}

/**
 * A context-agent thread's Goal board, read-only: the Goal and how it stands, its expected results,
 * and the Plan's Goal tasks grouped by where they stand. A Goal task opens to its details and task; its agent
 * opens as a tab of its own.
 */
export function GoalBoardView(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const query = useEnvironmentQuery(
    contextAgentBoardEnvironment.board({
      environmentId: props.environmentId,
      input: { threadId: props.threadId },
    }),
  );
  const canOperate = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  if (!query.isSuccess) {
    return (
      <PanelMessage>
        {query.error === null ? (
          <>
            <Spinner size="sm" />
            <T>Loading the board…</T>
          </>
        ) : (
          <T>Could not load the board.</T>
        )}
      </PanelMessage>
    );
  }
  const update = query.data;
  if (update === null) {
    return (
      <PanelMessage>
        <T>This thread has no context-agent board.</T>
      </PanelMessage>
    );
  }
  const board = update.board ?? null;
  if (board === null) {
    return (
      <PanelMessage>
        <T>No Goal yet. Its board shows here once the thread has a Goal.</T>
      </PanelMessage>
    );
  }
  const decisions = update.decisions ?? [];
  const context: BoardContext = {
    ...props,
    canOperate,
    board,
    agents: update.agents,
    decisions,
  };
  const groups = groupGoalTasks(board.goalTasks);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <GoalHeader board={board} />
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain pb-3">
        <BoardNotices {...context} />
        <WaitingSection
          {...context}
          approvals={update.approvals ?? []}
          decisions={decisionsWithoutGoalTask(board, decisions)}
          wiki={update.wiki}
          questions={update.questions}
          briefing={update.briefing}
        />
        {update.wiki === undefined ? null : (
          <WikiSection {...context} wiki={update.wiki} questions={update.questions} />
        )}
        {update.questions === undefined ? null : (
          <QuestionsSection {...context} questions={update.questions} />
        )}
        {update.briefing === undefined || asksGoalMergeReview(decisions) ? null : (
          <GoalMergeBriefingSection briefing={update.briefing} questions={update.questions} />
        )}
        {board.expectedResults.length === 0 ? null : (
          <section aria-labelledby="context-agent-board-expected-results" className="pt-2.5">
            <SectionHeading id="context-agent-board-expected-results">
              <T context="heading of a Goal's expected results">Expected results</T>
            </SectionHeading>
            <ul className="flex flex-col gap-2 px-3">
              {board.expectedResults.map((expectedResult) => (
                <ExpectedResultRow key={expectedResult.id} expectedResult={expectedResult} />
              ))}
            </ul>
          </section>
        )}
        <section aria-labelledby="context-agent-board-goal-tasks" className="px-1 pt-1">
          <SectionHeading id="context-agent-board-goal-tasks">
            <T context="heading of a context-agent Goal's tasks">Goal tasks</T>
          </SectionHeading>
          {groups.length === 0 ? (
            <p className="px-2.5 text-sm text-muted-foreground">
              <T>No Goal tasks yet.</T>
            </p>
          ) : (
            <div className="flex flex-col gap-1">
              {groups.map((group) => (
                <GoalTaskGroupSection key={group.key} {...context} group={group} />
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
