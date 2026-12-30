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
import { useGT, useMessages } from "gt-react";
import { ShieldQuestionIcon } from "lucide-react";

import { BoardAnswers, type GoalBoardAccess } from "./GoalBoardAnswers";
import { GoalMergeBriefingBlock } from "./GoalBoardBriefing";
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
    <div className="flex flex-col gap-1.5">
      <p className="whitespace-pre-wrap wrap-anywhere text-muted-foreground">
        {decisionDetailText(question, m)}
      </p>
      {specVerification === null ? null : (
        <div className="flex flex-col gap-1 rounded-md border border-border/60 bg-background/60 p-2 text-xs">
          {specVerification.specSummary === "" ? null : (
            <p className="wrap-anywhere text-foreground/85">
              <span className="font-medium">{gt`Spec:`}</span> {specVerification.specSummary}
            </p>
          )}
          {specVerification.extractedSignature === "" ? null : (
            <pre className="overflow-x-auto rounded-md bg-muted/60 px-2 py-1 font-mono text-2xs text-foreground">
              {specVerification.extractedSignature}
            </pre>
          )}
        </div>
      )}
      {mergeReview === null ? null : (
        <GoalMergeBriefingBlock briefing={briefing} questions={questions} review={mergeReview} />
      )}
    </div>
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
  const heading = decisionTitle(decision.question, m);
  return (
    <div
      role="group"
      aria-label={heading}
      data-goal-task-decision={decision.requestId}
      className="flex flex-col gap-1.5"
    >
      <p className="font-medium text-foreground/85">{heading}</p>
      <DecisionDetail decision={decision} questions={props.questions} briefing={props.briefing} />
      {decision.factsChanged ? (
        <p className="text-warning-foreground">{gt`The facts changed since it first asked.`}</p>
      ) : null}
      {decision.choices.length === 0 && goalMergeReviewQuestion(decision.question) !== null ? (
        <p className="text-xs text-warning-foreground">{gt`Reload the Goal to review the latest spec. If this persists, update the engine.`}</p>
      ) : (
        <BoardAnswers {...props} answers={decisionAnswers(decision)} />
      )}
    </div>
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
    <div data-goal-task-approval className="flex flex-col gap-1.5">
      <p className="font-medium text-foreground/85">
        {gt`The planner added this Goal task while the board ran; it waits for your approval.`}
      </p>
      {review === null ? null : (
        <p className="whitespace-pre-wrap wrap-anywhere text-muted-foreground">{review}</p>
      )}
      <BoardAnswers {...props} answers={goalTaskApprovalAnswers(goalTask)} />
    </div>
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
    <li data-tool-approval={approval.id} className="flex min-w-0 items-start gap-2 text-xs">
      <ShieldQuestionIcon aria-hidden className="mt-px size-3.5 shrink-0 text-warning-foreground" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="text-foreground/85">
          <span className="font-medium">
            {props.agent === null ? approval.subagentId : goalTaskAgentTitle(props.agent, m)}
          </span>
          {" · "}
          <span className="font-mono">{approval.toolName}</span>
        </p>
        <p className="font-mono break-all text-muted-foreground">{approval.detail}</p>
        <p className="whitespace-pre-wrap wrap-anywhere text-muted-foreground">
          {toolApprovalReasonText(approval, m)}
        </p>
        <BoardAnswers {...props} answers={toolApprovalAnswers(approval)} />
      </div>
    </li>
  );
}

function StagedPlanPrompt(props: GoalBoardAccess & { readonly board: ContextAgentGoalBoard }) {
  const { approval, startPending } = props.board;
  const gt = useGT();
  return (
    <div data-staged-plan-wait className="flex flex-col gap-1.5 text-xs">
      <p className="font-medium text-foreground/85">
        {startPending
          ? gt`The Plan is approved. The Goal board has not started.`
          : gt`The Plan is ready for your review before Goal tasks start.`}
      </p>
      <p className="text-muted-foreground">
        {!approval
          ? gt`Reload the Goal to review the latest Plan. If this persists, update the engine.`
          : startPending
            ? gt`Start the board again without approving the Plan twice.`
            : gt`Suspend or inspect Goal tasks below, then start the board when ready.`}
      </p>
      {approval ? (
        <BoardAnswers {...props} answers={[startBoardAnswer(approval, startPending === true)]} />
      ) : null}
    </div>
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
    <section
      aria-labelledby="context-agent-board-waiting"
      data-board-waiting
      className="mx-3 flex flex-col gap-2 rounded-lg border border-warning/40 bg-warning/5 px-2.5 py-2"
    >
      <h3
        id="context-agent-board-waiting"
        className="text-2xs font-medium text-muted-foreground select-none"
      >
        {gt({ context: "heading of what a context-agent Goal asks a person" })`Waiting for you`}
      </h3>
      {specWaiting && props.wiki !== undefined ? (
        <WikiSpecPrompt {...props} wiki={props.wiki} />
      ) : null}
      {userPending ? (
        <p className="whitespace-pre-wrap wrap-anywhere text-muted-foreground">{gt`The planner is waiting for your answer in the conversation.`}</p>
      ) : null}
      {props.board.runningUnknown ? (
        <p className="whitespace-pre-wrap wrap-anywhere text-muted-foreground">{gt`Could not read the Goal board. Reopen it to check whether it started.`}</p>
      ) : stagedWaiting ? (
        <StagedPlanPrompt {...props} />
      ) : null}
      {props.decisions.map((decision) => (
        <div key={decision.requestId} className="text-xs">
          <DecisionPrompt {...props} decision={decision} />
        </div>
      ))}
      {props.approvals.length === 0 ? null : (
        <ul className="flex flex-col gap-2.5">
          {props.approvals.map((approval) => (
            <ToolApprovalRow
              key={approval.id}
              {...props}
              approval={approval}
              agent={props.agents.find((agent) => agent.id === approval.subagentId) ?? null}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
