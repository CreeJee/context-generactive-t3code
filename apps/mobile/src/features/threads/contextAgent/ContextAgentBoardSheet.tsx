import {
  asksPreReleaseReview,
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
  goalTaskAgentsByState,
  goalTaskAgentTitle,
  goalTaskCurrentAgent,
  GOAL_BOARD_STATE_LABELS,
  goalBoardState,
  groupGoalTasks,
  EXPECTED_RESULT_STATE_LABELS,
} from "@t3tools/client-runtime/context-agent-board-presentation";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type {
  ContextAgentBoardAgent,
  ContextAgentGoalTask,
  ContextAgentBoardExpectedResult,
  ContextAgentGoalTaskStatus,
  ContextAgentDeveloperDecision,
  ContextAgentGoalBoard,
  ContextAgentDomainQuestions,
  ContextAgentGoalWiki,
  ContextAgentExpectedResultState,
  ContextAgentPreReleaseBriefing,
  ContextAgentToolApproval,
} from "@t3tools/contracts/contextAgentBoard";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { T, useGT, useMessages } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { type AppSymbolName, SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { SheetHeader } from "../../../components/ui/SheetHeader";
import { cn } from "../../../lib/cn";
import { tryOpenWebLink } from "../../../lib/openExternalUrl";
import { contextAgentBoardEnvironment } from "../../../state/contextAgentBoard";
import { useEnvironmentQuery } from "../../../state/query";
import { useEnvironmentScope } from "../../../state/session";
import { PullRequestGlyph } from "../../pull-requests/pullRequestGlyphs";
import { SubagentStatusDot } from "../SubagentStatusDot";
import { BOARD_AGENT_STATUS, type GoalBoardTarget, useGoalBoard } from "./goalBoardTarget";
import { BoardAnswers, type GoalBoardAccess } from "./GoalBoardAnswers";
import { PreReleaseBriefingSection } from "./GoalBoardBriefing";
import { GoalBoardFold, GoalBoardHeading } from "./GoalBoardFold";
import { QuestionsSection } from "./GoalBoardQuestions";
import { GoalTaskApprovalPrompt, DecisionPrompt, WaitingSection } from "./GoalBoardWaits";
import { WikiSection } from "./GoalBoardWiki";

/** A statement longer than this starts folded to a few lines. */
const LONG_STATEMENT = 280;

const GOAL_TASK_STATUS_SYMBOLS = {
  backlog: "circle.dashed",
  ready: "circle.dashed",
  in_progress: "circle.inset.filled",
  verify: "eye",
  developer_decision: "questionmark.bubble",
  done: "checkmark.circle",
  blocked: "slash.circle",
} satisfies Record<ContextAgentGoalTaskStatus, AppSymbolName>;

const EXPECTED_RESULT_STATE_SYMBOLS = {
  unplanned: "circle.dashed",
  in_progress: "circle.inset.filled",
  awaiting_verification: "clock",
  met: "checkmark.circle",
  not_met: "xmark.circle.fill",
} satisfies Record<ContextAgentExpectedResultState, AppSymbolName>;

const NOTICE_SYMBOLS = {
  paused: "pause",
  orchestration: "exclamationmark.triangle",
  planner: "exclamationmark.triangle",
  all_goal_tasks_suspended: "exclamationmark.triangle",
  unverified: "exclamationmark.triangle",
  merge: PullRequestGlyph.merged,
} satisfies Record<BoardNotice["kind"], AppSymbolName>;

/** Opens one of the board's agents as a sheet of its own. */
type OpenAgent = (agent: ContextAgentBoardAgent, title: string) => void;

interface BoardContext extends GoalBoardAccess {
  readonly board: ContextAgentGoalBoard;
  readonly agents: ReadonlyArray<ContextAgentBoardAgent>;
  readonly decisions: ReadonlyArray<ContextAgentDeveloperDecision>;
  readonly onOpenAgent: OpenAgent;
}

function SheetMessage(props: { readonly busy?: boolean; readonly children: ReactNode }) {
  return (
    <View className="flex-row items-center justify-center gap-2 pt-6">
      {props.busy ? <AppActivityIndicator size="small" /> : null}
      <Text className="text-center text-sm text-foreground-muted">{props.children}</Text>
    </View>
  );
}

function GoalHeader({ board }: { readonly board: ContextAgentGoalBoard }) {
  const gt = useGT();
  const m = useMessages();
  const state = goalBoardState(board);
  const statement = board.goal?.statement ?? null;
  const long = statement !== null && statement.length > LONG_STATEMENT;
  const [open, setOpen] = useState(false);
  return (
    <View className="gap-1.5">
      <View className="flex-row items-center gap-2">
        <SymbolView name="target" size={14} tintColorClassName="accent-foreground-muted" />
        <Text accessibilityRole="header" className="flex-1 font-t3-bold text-sm text-foreground">
          {gt({ context: "heading of a context-agent Goal's board" })`Goal`}
        </Text>
        <Text
          className={cn(
            "text-xs",
            state === "stopped" ? "text-danger-foreground" : "text-foreground-muted",
          )}
        >
          {m(GOAL_BOARD_STATE_LABELS[state])}
        </Text>
      </View>
      {statement === null ? null : (
        <View className="items-start gap-0.5">
          <Text
            selectable
            numberOfLines={long && !open ? 4 : undefined}
            className="text-sm leading-normal text-foreground"
          >
            {statement}
          </Text>
          {long ? (
            <Button
              size="compact"
              tone="text"
              label={open ? gt`Show less` : gt`Show more`}
              onPress={() => setOpen(!open)}
            />
          ) : null}
        </View>
      )}
      {board.targetBranch === null ? null : (
        <Text numberOfLines={1} className="text-xs text-foreground-muted">
          {gt`Merges into ${{ branch: board.targetBranch }}`}
        </Text>
      )}
    </View>
  );
}

function BoardNoticeRow(props: BoardContext & { readonly notice: BoardNotice }) {
  const { note, pullRequestUrl, ...notice } = props.notice;
  const gt = useGT();
  const m = useMessages();
  return (
    <View className="flex-row gap-2">
      <SymbolView
        name={NOTICE_SYMBOLS[notice.kind]}
        size={13}
        tintColorClassName={
          notice.warning ? "accent-warning-foreground" : "accent-foreground-muted"
        }
      />
      <View className="min-w-0 flex-1 gap-1">
        <Text className="text-xs text-foreground-muted">{m(notice.text)}</Text>
        {note === null ? null : (
          <Text selectable className="text-xs text-foreground-muted">
            {note}
          </Text>
        )}
        {notice.answer === null ? null : <BoardAnswers {...props} answers={[notice.answer]} />}
        {pullRequestUrl === null ? null : (
          <Button
            size="compact"
            tone="text"
            icon="arrow.up.right"
            label={gt`Open the pull request`}
            onPress={() => void tryOpenWebLink(pullRequestUrl, "pull-request")}
          />
        )}
      </View>
    </View>
  );
}

/** What the Goal's orchestration, its planner and the Goal's merge need a person to know. */
function BoardNotices(props: BoardContext) {
  const notices = boardNotices(props.board);
  if (notices.length === 0) return null;
  return (
    <View className="gap-2.5">
      {notices.map((notice) => (
        <BoardNoticeRow key={notice.kind} {...props} notice={notice} />
      ))}
    </View>
  );
}

function GoalTaskAgentRow(props: {
  readonly agent: ContextAgentBoardAgent;
  readonly onOpen: OpenAgent;
}) {
  const { agent } = props;
  const gt = useGT();
  const m = useMessages();
  const title = goalTaskAgentTitle(agent, m);
  const status = BOARD_AGENT_STATUS[agent.status];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint={gt`Opens this agent's conversation`}
      onPress={() => props.onOpen(agent, title)}
      className="min-h-11 flex-row items-center gap-2.5 py-2 active:opacity-70"
    >
      <SubagentStatusDot tone={status.tone} placement="sheet" />
      <View className="min-w-0 flex-1">
        <Text numberOfLines={1} className="text-sm text-foreground">
          {title}
        </Text>
        {agent.role === "goal_task" ? null : (
          <Text numberOfLines={1} className="text-xs text-foreground-muted">
            {goalTaskAgentRoleLabel(agent.role, m)}
          </Text>
        )}
      </View>
      <Text
        className={cn(
          "text-xs",
          agent.status === "failed" ? "text-danger-foreground" : "text-foreground-muted",
        )}
      >
        {m(status.label)}
      </Text>
      <SymbolView name="chevron.right" size={11} tintColorClassName="accent-foreground-muted" />
    </Pressable>
  );
}

/**
 * The agents the Goal runs on its board, running ones first. A row opens the agent's
 * conversation; finished ones start folded.
 */
function GoalTaskAgentsSection(props: {
  readonly agents: ReadonlyArray<ContextAgentBoardAgent>;
  readonly onOpenAgent: OpenAgent;
}) {
  const gt = useGT();
  const { running, finished } = goalTaskAgentsByState(props.agents);
  return (
    <View className="gap-1">
      <GoalBoardHeading>
        {running.length > 0
          ? gt`Goal task agents · ${{ runningCount: running.length }} running`
          : gt({
              context: "thread details section: agents a context-agent Goal runs",
            })`Goal task agents`}
      </GoalBoardHeading>
      {props.agents.length === 0 ? (
        <Text className="py-2 text-sm text-foreground-muted">{gt`No Goal task agents yet.`}</Text>
      ) : null}
      {running.map((agent) => (
        <GoalTaskAgentRow key={agent.id} agent={agent} onOpen={props.onOpenAgent} />
      ))}
      {finished.length === 0 ? null : (
        <GoalBoardFold
          label={gt`Finished Goal task agents`}
          count={finished.length}
          startsOpen={false}
        >
          {finished.map((agent) => (
            <GoalTaskAgentRow key={agent.id} agent={agent} onOpen={props.onOpenAgent} />
          ))}
        </GoalBoardFold>
      )}
    </View>
  );
}

function ExpectedResultRow({
  expectedResult,
}: {
  readonly expectedResult: ContextAgentBoardExpectedResult;
}) {
  const m = useMessages();
  return (
    <View className="flex-row gap-2">
      <SymbolView
        name={EXPECTED_RESULT_STATE_SYMBOLS[expectedResult.state]}
        size={13}
        tintColorClassName={
          expectedResult.state === "met"
            ? "accent-adaptive-emerald-600-400"
            : expectedResult.state === "not_met"
              ? "accent-danger-foreground"
              : "accent-foreground-muted"
        }
      />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text selectable className="text-sm text-foreground">
          <Text className="font-mono text-2xs text-foreground-muted">{expectedResult.id} </Text>
          {expectedResult.text}
        </Text>
        <Text className="text-xs text-foreground-muted">
          {m(EXPECTED_RESULT_STATE_LABELS[expectedResult.state])}
          {expectedResult.summary === null ? null : `: ${expectedResult.summary}`}
        </Text>
      </View>
    </View>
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
      <View className="flex-row items-center gap-1.5">
        <AppActivityIndicator size="small" />
        <Text className="text-xs text-foreground-muted">
          <T>Loading the Goal task…</T>
        </Text>
      </View>
    ) : (
      <Text className="text-xs text-danger-foreground">
        <T>Could not load the Goal task's details.</T>
      </Text>
    );
  }
  const details = query.data;
  if (details === null) return null;
  return (
    <>
      {details.description.trim() === "" ? null : (
        <Text selectable className="text-xs leading-normal text-foreground">
          {details.description}
        </Text>
      )}
      {details.acceptanceCriteria.length === 0 ? null : (
        <View className="gap-0.5">
          <Text className="font-t3-medium text-xs text-foreground-secondary">
            {gt`Acceptance criteria`}
          </Text>
          {details.acceptanceCriteria.map((criterion, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- criteria have no identity besides position
            <Text key={index} selectable className="text-xs leading-normal text-foreground">
              {`• ${criterion}`}
            </Text>
          ))}
        </View>
      )}
      {details.folder === null ? null : (
        <View className="gap-0.5">
          <Text selectable className="text-xs text-foreground-muted">
            {gt`Folder`}: <Text className="font-mono">{details.folder.path}</Text>
          </Text>
          {details.folder.branch === null ? null : (
            <Text selectable className="text-xs text-foreground-muted">
              {gt`Branch`}: <Text className="font-mono">{details.folder.branch}</Text>
            </Text>
          )}
        </View>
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
    <View className="gap-2 pb-2 pl-6">
      {goalTask.pendingReason === null ? null : (
        <View className="gap-0.5">
          <Text className="font-t3-medium text-xs text-foreground">
            {goalTaskPendingText(goalTask.pendingReason, m)}
          </Text>
          {goalTask.pendingReason.note === null ? null : (
            <Text
              selectable
              className="border-l-2 border-border pl-2 text-xs leading-normal text-foreground-muted"
            >
              {goalTask.pendingReason.note}
            </Text>
          )}
        </View>
      )}
      {goalTask.failures === 0 ? null : (
        <Text className="text-xs text-foreground-muted">
          {gt`Failed attempts: ${{ count: goalTask.failures }}`}
        </Text>
      )}
      {agent === null ? null : (
        <View className="flex-row flex-wrap items-center gap-x-2">
          <Text className="text-xs text-foreground-muted">
            {goalTaskAgentRoleLabel(agent.role, m)} · {m(BOARD_AGENT_STATUS[agent.status].label)}
          </Text>
          <Button
            size="compact"
            tone="text"
            label={gt({
              context: "opens a context-agent Goal task agent's conversation",
            })`Open agent`}
            onPress={() => props.onOpenAgent(agent, goalTaskAgentTitle(agent, m))}
          />
        </View>
      )}
      {goalTaskPlanLines(board, goalTask, m).map((line) => (
        <Text key={line} className="text-xs text-foreground-muted">
          {line}
        </Text>
      ))}
      {canToggleGoalTaskSuspension(board, goalTask) ? (
        <BoardAnswers {...props} answers={[goalTaskSuspensionAnswer(goalTask)]} />
      ) : null}
      <GoalTaskContract {...props} goalTaskId={goalTask.id} />
    </View>
  );
}

function GoalTaskRow(props: BoardContext & { readonly goalTask: ContextAgentGoalTask }) {
  const { goalTask } = props;
  const gt = useGT();
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const working = props.agents.some(
    (agent) => agent.goalTaskId === goalTask.id && agent.status === "running",
  );
  const decision = props.decisions.find((waiting) => waiting.goalTaskId === goalTask.id) ?? null;
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => {
          void Haptics.selectionAsync();
          setOpen(!open);
        }}
        className="min-h-10 flex-row items-center gap-2 py-1.5 active:opacity-70"
      >
        <View className="w-4 items-center">
          {working ? (
            <AppActivityIndicator size="small" />
          ) : (
            <SymbolView
              name={GOAL_TASK_STATUS_SYMBOLS[goalTask.status]}
              size={13}
              tintColorClassName={
                goalTask.status === "done"
                  ? "accent-adaptive-emerald-600-400"
                  : goalTask.status === "blocked"
                    ? "accent-danger-foreground"
                    : "accent-foreground-muted"
              }
            />
          )}
        </View>
        <Text className="font-mono text-2xs tabular-nums text-foreground-muted">
          #{goalTask.number}
        </Text>
        <Text
          numberOfLines={open ? undefined : 1}
          className="min-w-0 flex-1 text-sm text-foreground"
        >
          {goalTask.title}
        </Text>
        {goalTask.suspended ? (
          <Text className="text-2xs text-foreground-muted">
            {gt({ context: "a suspended context-agent Goal task" })`Suspended`}
          </Text>
        ) : null}
        {goalTask.pendingReason === null ? null : (
          <Text numberOfLines={1} className="max-w-28 text-2xs text-warning-foreground">
            {m(GOAL_TASK_PENDING_REASON_LABELS[goalTask.pendingReason.reason])}
          </Text>
        )}
      </Pressable>
      {decision === null && goalTask.approval === null ? null : (
        // What waits for a person shows without opening the Goal task.
        <View className="gap-2 pb-2 pl-6">
          {decision === null ? null : <DecisionPrompt {...props} decision={decision} />}
          {goalTask.approval === null ? null : <GoalTaskApprovalPrompt {...props} />}
        </View>
      )}
      {open ? <GoalTaskDetails {...props} /> : null}
    </View>
  );
}

function GoalTaskGroupSection(props: BoardContext & { readonly group: GoalTaskGroup }) {
  const { group } = props;
  const m = useMessages();
  return (
    <View>
      <GoalBoardFold
        label={m(GOAL_TASK_GROUP_LABELS[group.key])}
        count={group.goalTasks.length}
        // Finished Goal tasks matter least once the board runs; their group starts folded.
        startsOpen={group.key !== "done"}
      >
        {group.goalTasks.map((goalTask) => (
          <GoalTaskRow key={goalTask.id} {...props} goalTask={goalTask} />
        ))}
      </GoalBoardFold>
    </View>
  );
}

/** The Goal, its expected results and the Plan's Goal tasks, with what waits for a person on them. */
function GoalBoard(
  props: BoardContext & {
    readonly approvals: ReadonlyArray<ContextAgentToolApproval>;
    readonly wiki?: ContextAgentGoalWiki | undefined;
    readonly questions?: ContextAgentDomainQuestions | undefined;
    readonly briefing?: ContextAgentPreReleaseBriefing | undefined;
  },
) {
  const { board } = props;
  const groups = groupGoalTasks(board.goalTasks);
  return (
    <>
      <GoalHeader board={board} />
      <BoardNotices {...props} />
      <WaitingSection {...props} decisions={decisionsWithoutGoalTask(board, props.decisions)} />
      {props.wiki === undefined ? null : <WikiSection {...props} wiki={props.wiki} />}
      {props.questions === undefined ? null : (
        <QuestionsSection {...props} questions={props.questions} />
      )}
      {props.briefing === undefined || asksPreReleaseReview(props.decisions) ? null : (
        <PreReleaseBriefingSection briefing={props.briefing} questions={props.questions} />
      )}
      <GoalTaskAgentsSection agents={props.agents} onOpenAgent={props.onOpenAgent} />
      {board.expectedResults.length === 0 ? null : (
        <View className="gap-2">
          <GoalBoardHeading>
            <T context="heading of a Goal's expected results">Expected results</T>
          </GoalBoardHeading>
          {board.expectedResults.map((expectedResult) => (
            <ExpectedResultRow key={expectedResult.id} expectedResult={expectedResult} />
          ))}
        </View>
      )}
      <View className="gap-1">
        <GoalBoardHeading>
          <T context="heading of a context-agent Goal's tasks">Goal tasks</T>
        </GoalBoardHeading>
        {groups.length === 0 ? (
          <Text className="py-2 text-sm text-foreground-muted">
            <T>No Goal tasks yet.</T>
          </Text>
        ) : (
          groups.map((group) => <GoalTaskGroupSection key={group.key} {...props} group={group} />)
        )}
      </View>
    </>
  );
}

/**
 * A context-agent thread's Goal board and Goal task agents: the Goal and how it stands, what waits for
 * the user, the agents the board runs, the expected results and the Plan's Goal tasks. An agent opens as
 * a sheet of its own; a client that can operate the thread answers what waits here.
 */
export function ContextAgentBoardSheet({ route }: StaticScreenProps<GoalBoardTarget>) {
  const target = route.params;
  const navigation = useNavigation();
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const query = useGoalBoard(target);
  const canOperate = useEnvironmentScope(target.environmentId, AuthOrchestrationOperateScope);
  const openAgent: OpenAgent = (agent, title) => {
    void Haptics.selectionAsync();
    navigation.navigate("ContextAgentGoalTaskAgent", { ...target, subagentId: agent.id, title });
  };
  const update = query.isSuccess ? query.data : undefined;
  const board = update?.board ?? null;
  const body =
    update === undefined ? (
      query.error === null ? (
        <SheetMessage busy>
          <T>Loading the board…</T>
        </SheetMessage>
      ) : (
        <SheetMessage>
          <T>Could not load the board.</T>
        </SheetMessage>
      )
    ) : update === null ? (
      <SheetMessage>
        <T>This thread has no context-agent board.</T>
      </SheetMessage>
    ) : board === null ? (
      <>
        <SheetMessage>
          <T>No Goal yet. Its board shows here once the thread has a Goal.</T>
        </SheetMessage>
        {update.agents.length === 0 ? null : (
          <GoalTaskAgentsSection agents={update.agents} onOpenAgent={openAgent} />
        )}
      </>
    ) : (
      <GoalBoard
        {...target}
        canOperate={canOperate}
        board={board}
        agents={update.agents}
        decisions={update.decisions ?? []}
        approvals={update.approvals ?? []}
        wiki={update.wiki}
        questions={update.questions}
        briefing={update.briefing}
        onOpenAgent={openAgent}
      />
    );
  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <SheetHeader title={gt`Goal board`} onClose={() => navigation.goBack()} />
      <ScreenContent>
        <ScrollView
          nestedScrollEnabled
          className="flex-1"
          // UIKit must inset content beneath the floating translucent iOS header.
          contentInsetAdjustmentBehavior="automatic"
          contentContainerClassName="gap-5 px-5 pt-2"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 8 }}
        >
          {body}
        </ScrollView>
      </ScreenContent>
    </View>
  );
}
