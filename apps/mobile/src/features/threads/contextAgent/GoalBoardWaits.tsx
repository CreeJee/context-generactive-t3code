import {
  goalTaskApprovalAnswers,
  goalTaskReviewText,
  decisionAnswers,
  startBoardAnswer,
  toolApprovalAnswers,
  toolApprovalReasonText,
} from "@t3tools/client-runtime/context-agent-board-content";
import {
  goalTaskAgentTitle,
  decisionDetailText,
  decisionTitle,
  isStagedPlanWaiting,
  isWikiSpecWaiting,
  goalMergeReviewQuestion,
  specVerificationQuestion,
} from "@t3tools/client-runtime/context-agent-board-presentation";
import type {
  ContextAgentBoardAgent,
  ContextAgentGoalTask,
  ContextAgentDeveloperDecision,
  ContextAgentGoalBoard,
  ContextAgentDomainQuestions,
  ContextAgentGoalWiki,
  ContextAgentGoalMergeBriefing,
  ContextAgentToolApproval,
} from "@t3tools/contracts/contextAgentBoard";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { BoardAnswers, type GoalBoardAccess } from "./GoalBoardAnswers";
import { GoalMergeBriefingBlock } from "./GoalBoardBriefing";
import { GoalBoardHeading } from "./GoalBoardFold";
import { WikiSpecPrompt } from "./GoalBoardWiki";

/** What the decision asks, plus the details of Goal merge review or of the spec verification. */
function DecisionDetail({
  decision,
  questions,
  briefing,
}: {
  readonly decision: ContextAgentDeveloperDecision;
  readonly questions?: ContextAgentDomainQuestions | undefined;
  readonly briefing?: ContextAgentGoalMergeBriefing | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const { question } = decision;
  const specVerification = specVerificationQuestion(question);
  const mergeReview = goalMergeReviewQuestion(question);
  return (
    <View className="gap-1.5">
      <Text selectable className="text-xs leading-normal text-foreground-muted">
        {decisionDetailText(question, m)}
      </Text>
      {specVerification === null ? null : (
        <View className="gap-1 rounded-xl border border-border/60 bg-subtle p-2.5">
          {specVerification.specSummary === "" ? null : (
            <Text selectable className="text-xs text-foreground">
              {gt`Spec:`} {specVerification.specSummary}
            </Text>
          )}
          {specVerification.extractedSignature === "" ? null : (
            <Text selectable className="font-mono text-2xs text-foreground">
              {specVerification.extractedSignature}
            </Text>
          )}
        </View>
      )}
      {mergeReview === null ? null : (
        <GoalMergeBriefingBlock briefing={briefing} questions={questions} review={mergeReview} />
      )}
    </View>
  );
}

/** A Goal task's decision with its answers; a client that cannot run the thread only reads it. */
export function DecisionPrompt(
  props: GoalBoardAccess & {
    readonly decision: ContextAgentDeveloperDecision;
    readonly questions?: ContextAgentDomainQuestions | undefined;
    readonly briefing?: ContextAgentGoalMergeBriefing | undefined;
  },
) {
  const { decision } = props;
  const gt = useGT();
  const m = useMessages();
  return (
    <View className="gap-1.5">
      <Text className="font-t3-medium text-sm text-foreground">
        {decisionTitle(decision.question, m)}
      </Text>
      <DecisionDetail decision={decision} questions={props.questions} briefing={props.briefing} />
      {decision.factsChanged ? (
        <Text className="text-xs text-warning-foreground">
          {gt`The facts changed since it first asked.`}
        </Text>
      ) : null}
      {decision.choices.length === 0 && goalMergeReviewQuestion(decision.question) !== null ? (
        <Text className="text-xs text-warning-foreground">{gt`Reload the Goal to review the latest spec. If this persists, update the engine.`}</Text>
      ) : (
        <BoardAnswers {...props} answers={decisionAnswers(decision)} />
      )}
    </View>
  );
}

/** Why a Goal task waits for approval, as the reviewer put it, with Approve and Cancel. */
export function GoalTaskApprovalPrompt(
  props: GoalBoardAccess & { readonly goalTask: ContextAgentGoalTask },
) {
  const { goalTask } = props;
  const gt = useGT();
  const m = useMessages();
  const review = goalTaskReviewText(goalTask, m);
  return (
    <View className="gap-1.5">
      <Text className="font-t3-medium text-sm text-foreground">
        {gt`The planner added this Goal task while the board ran; it waits for your approval.`}
      </Text>
      {review === null ? null : (
        <Text selectable className="text-xs leading-normal text-foreground-muted">
          {review}
        </Text>
      )}
      <BoardAnswers {...props} answers={goalTaskApprovalAnswers(goalTask)} />
    </View>
  );
}

/** One of the Goal's agents' tool calls that waits for a person. */
function ToolApprovalRow(
  props: GoalBoardAccess & {
    readonly approval: ContextAgentToolApproval;
    readonly agent: ContextAgentBoardAgent | null;
  },
) {
  const { approval } = props;
  const m = useMessages();
  return (
    <View className="flex-row gap-2">
      <SymbolView
        name="exclamationmark.shield"
        size={14}
        tintColorClassName="accent-warning-foreground"
      />
      <View className="min-w-0 flex-1 gap-1">
        <Text className="text-sm text-foreground">
          <Text className="font-t3-medium">
            {props.agent === null ? approval.subagentId : goalTaskAgentTitle(props.agent, m)}
          </Text>
          {" · "}
          <Text className="font-mono text-xs">{approval.toolName}</Text>
        </Text>
        <Text selectable className="font-mono text-xs text-foreground-muted">
          {approval.detail}
        </Text>
        <Text className="text-xs leading-normal text-foreground-muted">
          {toolApprovalReasonText(approval, m)}
        </Text>
        <BoardAnswers {...props} answers={toolApprovalAnswers(approval)} />
      </View>
    </View>
  );
}

function StagedPlanPrompt(props: GoalBoardAccess & { readonly board: ContextAgentGoalBoard }) {
  const { approval, startPending } = props.board;
  const gt = useGT();
  return (
    <View className="gap-1.5">
      <Text className="font-t3-medium text-sm text-foreground">
        {startPending
          ? gt`The Plan is approved. The Goal board has not started.`
          : gt`The Plan is ready for your review before Goal tasks start.`}
      </Text>
      <Text className="text-xs leading-normal text-foreground-muted">
        {!approval
          ? gt`Reload the Goal to review the latest Plan. If this persists, update the engine.`
          : startPending
            ? gt`Start the board again without approving the Plan twice.`
            : gt`Suspend or inspect Goal tasks below, then start the board when ready.`}
      </Text>
      {approval ? (
        <BoardAnswers {...props} answers={[startBoardAnswer(approval, startPending === true)]} />
      ) : null}
    </View>
  );
}

/**
 * What waits for a person outside the Goal task list: Goal spec review, the agents' tool calls,
 * and decisions about the Goal itself or a Goal task no longer on the Plan.
 */
export function WaitingSection(
  props: GoalBoardAccess & {
    readonly board: ContextAgentGoalBoard;
    readonly approvals: ReadonlyArray<ContextAgentToolApproval>;
    readonly decisions: ReadonlyArray<ContextAgentDeveloperDecision>;
    readonly agents: ReadonlyArray<ContextAgentBoardAgent>;
    readonly wiki?: ContextAgentGoalWiki | undefined;
    readonly questions?: ContextAgentDomainQuestions | undefined;
    readonly briefing?: ContextAgentGoalMergeBriefing | undefined;
  },
) {
  const gt = useGT();
  const specWaiting = isWikiSpecWaiting(props.wiki);
  const stagedWaiting = isStagedPlanWaiting(props.board);
  const userPending = props.board.goalTasks.some((t) => t.pendingReason?.awaitingUser);
  if (
    !specWaiting &&
    !stagedWaiting &&
    !userPending &&
    !props.board.runningUnknown &&
    props.approvals.length === 0 &&
    props.decisions.length === 0
  ) {
    return null;
  }
  return (
    <View className="gap-3 rounded-[20px] border border-warning-border bg-card-alt p-4">
      <GoalBoardHeading>
        {gt({ context: "heading of what a context-agent Goal asks a person" })`Waiting for you`}
      </GoalBoardHeading>
      {specWaiting && props.wiki !== undefined ? (
        <WikiSpecPrompt {...props} wiki={props.wiki} />
      ) : null}
      {userPending ? (
        <Text className="text-xs text-foreground-muted">{gt`The planner is waiting for your answer in the conversation.`}</Text>
      ) : null}
      {props.board.runningUnknown ? (
        <Text className="text-xs text-foreground-muted">{gt`Could not read the Goal board. Reopen it to check whether it started.`}</Text>
      ) : stagedWaiting ? (
        <StagedPlanPrompt {...props} />
      ) : null}
      {props.decisions.map((decision) => (
        <DecisionPrompt key={decision.requestId} {...props} decision={decision} />
      ))}
      {props.approvals.map((approval) => (
        <ToolApprovalRow
          key={approval.id}
          {...props}
          approval={approval}
          agent={props.agents.find((agent) => agent.id === approval.subagentId) ?? null}
        />
      ))}
    </View>
  );
}
