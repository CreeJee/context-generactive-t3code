import {
  canToggleCardHold,
  cardAgentTitle,
  decisionChoiceLabel,
  decisionDetailText,
  decisionKind,
  decisionTitle,
  isStagedPlanWaiting,
  isWikiSpecWaiting,
  preReleaseReviewQuestion,
  specCheckQuestion,
} from "@t3tools/client-runtime/context-agent-board-presentation";
import {
  type ContextAgentBoardAgent,
  type ContextAgentBoardCard,
  ContextAgentCommand,
  type ContextAgentDecision,
  type ContextAgentGoalBoard,
  type ContextAgentGoalQuestions,
  type ContextAgentGoalWiki,
  type ContextAgentPreReleaseBriefing,
  type ContextAgentToolApproval,
} from "@t3tools/contracts/contextAgentBoard";
import { useGT, useMessages } from "gt-react";
import { ShieldQuestionIcon } from "lucide-react";

import { Button, InlineButton } from "../ui/button";
import { Spinner } from "../ui/spinner";
import {
  PreReleaseBriefingBlock,
  useBoardCommand,
  type WaitContext,
  WikiSpecWaitCard,
} from "./GoalBoardFactorySections";

export type { WaitContext };

/** What the decision asks, from the facts the board read, plus Checkpoint ② / spec-check details. */
function DecisionDetail({
  decision,
  questions,
  briefing,
}: {
  readonly decision: ContextAgentDecision;
  readonly questions?: ContextAgentGoalQuestions | undefined;
  readonly briefing?: ContextAgentPreReleaseBriefing | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const { question } = decision;
  const specCheck = specCheckQuestion(question);
  const preRelease = preReleaseReviewQuestion(question);
  return (
    <div className="flex flex-col gap-1.5">
      <p className="whitespace-pre-wrap wrap-anywhere text-muted-foreground">
        {decisionDetailText(question, m)}
      </p>
      {specCheck === null ? null : (
        <div className="flex flex-col gap-1 rounded-md border border-border/60 bg-background/60 p-2 text-xs">
          {specCheck.specSummary === "" ? null : (
            <p className="wrap-anywhere text-foreground/85">
              <span className="font-medium">{gt`Spec:`}</span> {specCheck.specSummary}
            </p>
          )}
          {specCheck.extractedSignature === "" ? null : (
            <pre className="overflow-x-auto rounded-md bg-muted/60 px-2 py-1 font-mono text-2xs text-foreground">
              {specCheck.extractedSignature}
            </pre>
          )}
        </div>
      )}
      {preRelease === null ? null : (
        <PreReleaseBriefingBlock briefing={briefing} questions={questions} review={preRelease} />
      )}
    </div>
  );
}

/** A card's decision with its answers; a client that cannot run the thread only reads it. */
export function DecisionPrompt(
  props: WaitContext & {
    readonly decision: ContextAgentDecision;
    readonly questions?: ContextAgentGoalQuestions | undefined;
    readonly briefing?: ContextAgentPreReleaseBriefing | undefined;
  },
) {
  const { decision } = props;
  const gt = useGT();
  const m = useMessages();
  const command = useBoardCommand(props);
  const kind = decisionKind(decision.question);
  const heading = decisionTitle(decision.question, m);
  return (
    <div
      role="group"
      aria-label={heading}
      data-card-decision={decision.requestId}
      className="flex flex-col gap-1.5"
    >
      <p className="font-medium text-foreground/85">{heading}</p>
      <DecisionDetail decision={decision} questions={props.questions} briefing={props.briefing} />
      {decision.factsChanged ? (
        <p className="text-warning-foreground">{gt`The facts changed since it first asked.`}</p>
      ) : null}
      {props.canOperate ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {decision.choices.map((choice) => (
            <Button
              key={choice}
              size="xs"
              variant="outline"
              disabled={command.busy}
              onClick={() =>
                void command.run(
                  ContextAgentCommand.cases.AnswerDecision.make({
                    requestId: decision.requestId,
                    goalInstanceId: decision.goalInstanceId,
                    cardId: decision.cardId,
                    factsSeq: decision.factsSeq,
                    kind,
                    choice,
                  }),
                )
              }
            >
              {m(decisionChoiceLabel(kind, choice))}
            </Button>
          ))}
          {command.busy ? <Spinner size="xs" /> : null}
        </div>
      ) : null}
      {command.status}
    </div>
  );
}

/** Why a card waits for approval, as the reviewer put it, with Approve and Cancel. */
export function CardApprovalPrompt(props: WaitContext & { readonly card: ContextAgentBoardCard }) {
  const { card } = props;
  const gt = useGT();
  const command = useBoardCommand(props);
  const review = card.approval?.review ?? null;
  return (
    <div data-card-approval className="flex flex-col gap-1.5">
      <p className="font-medium text-foreground/85">
        {gt`The planner added this card while the board ran; it waits for your approval.`}
      </p>
      {review === null ? null : (
        <p className="whitespace-pre-wrap wrap-anywhere text-muted-foreground">
          {review.decision === "block"
            ? gt`The reviewer would block it: ${{ reason: review.reason }}`
            : gt`The reviewer asks you to decide: ${{ reason: review.reason }}`}
        </p>
      )}
      {props.canOperate ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="xs"
            disabled={command.busy}
            onClick={() =>
              void command.run(ContextAgentCommand.cases.ApproveCard.make({ cardId: card.id }))
            }
          >
            {gt({ context: "lets a context-agent card the planner added run" })`Approve`}
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={command.busy}
            onClick={() =>
              void command.run(ContextAgentCommand.cases.CancelCard.make({ cardId: card.id }))
            }
          >
            {gt({ context: "refuses a context-agent card the planner added" })`Cancel card`}
          </Button>
          {command.busy ? <Spinner size="xs" /> : null}
        </div>
      ) : null}
      {command.status}
    </div>
  );
}

/** One of the Goal's agents' tool calls that waits for a person. */
function ToolApprovalRow(
  props: WaitContext & {
    readonly approval: ContextAgentToolApproval;
    readonly agent: ContextAgentBoardAgent | null;
  },
) {
  const { approval } = props;
  const gt = useGT();
  const m = useMessages();
  const command = useBoardCommand(props);
  return (
    <li data-tool-approval={approval.id} className="flex min-w-0 items-start gap-2 text-xs">
      <ShieldQuestionIcon aria-hidden className="mt-px size-3.5 shrink-0 text-warning-foreground" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="text-foreground/85">
          <span className="font-medium">
            {props.agent === null ? approval.subagentId : cardAgentTitle(props.agent, m)}
          </span>
          {" · "}
          <span className="font-mono">{approval.toolName}</span>
        </p>
        <p className="font-mono break-all text-muted-foreground">{approval.detail}</p>
        <p className="whitespace-pre-wrap wrap-anywhere text-muted-foreground">
          {approval.askedBy === "every_call"
            ? gt`This tool asks on every call.`
            : gt`The review was unsure: ${{ reason: approval.reason }}`}
        </p>
        {props.canOperate ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="xs"
              disabled={command.busy}
              onClick={() =>
                void command.run(
                  ContextAgentCommand.cases.AnswerApproval.make({
                    approvalId: approval.id,
                    approved: true,
                  }),
                )
              }
            >
              {gt({ context: "lets a context-agent agent's tool call run" })`Allow`}
            </Button>
            <Button
              size="xs"
              variant="outline"
              disabled={command.busy}
              onClick={() =>
                void command.run(
                  ContextAgentCommand.cases.AnswerApproval.make({
                    approvalId: approval.id,
                    approved: false,
                  }),
                )
              }
            >
              {gt({ context: "refuses a context-agent agent's tool call" })`Deny`}
            </Button>
            {command.busy ? <Spinner size="xs" /> : null}
          </div>
        ) : null}
        {command.status}
      </div>
    </li>
  );
}

function StagedPlanWaitCard(props: WaitContext) {
  const gt = useGT();
  const command = useBoardCommand(props);
  return (
    <div data-staged-plan-wait className="flex flex-col gap-1.5 text-xs">
      <p className="font-medium text-foreground/85">
        {gt`The Plan is ready for your review before cards start.`}
      </p>
      <p className="text-muted-foreground">
        {gt`Hold or inspect cards below, then start the board when ready.`}
      </p>
      {props.canOperate ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="xs"
            disabled={command.busy}
            onClick={() => void command.run(ContextAgentCommand.cases.StartBoard.make({}))}
          >
            {gt({
              context: "approves a staged Plan and starts the context-agent board",
            })`Start board`}
          </Button>
          {command.busy ? <Spinner size="xs" /> : null}
        </div>
      ) : null}
      {command.status}
    </div>
  );
}

/**
 * What waits for a person outside the card list: Checkpoint ① spec review, the agents' tool calls,
 * and decisions about the Goal itself or a card no longer on the Plan.
 */
export function WaitingSection(
  props: WaitContext & {
    readonly board: ContextAgentGoalBoard;
    readonly approvals: ReadonlyArray<ContextAgentToolApproval>;
    readonly decisions: ReadonlyArray<ContextAgentDecision>;
    readonly agents: ReadonlyArray<ContextAgentBoardAgent>;
    readonly wiki?: ContextAgentGoalWiki | undefined;
    readonly questions?: ContextAgentGoalQuestions | undefined;
    readonly briefing?: ContextAgentPreReleaseBriefing | undefined;
  },
) {
  const gt = useGT();
  const specWaiting = isWikiSpecWaiting(props.wiki);
  const stagedWaiting = isStagedPlanWaiting(props.board);
  if (
    !specWaiting &&
    !stagedWaiting &&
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
        <WikiSpecWaitCard {...props} wiki={props.wiki} />
      ) : null}
      {stagedWaiting ? <StagedPlanWaitCard {...props} /> : null}
      {props.decisions.map((decision) => (
        <div key={decision.requestId} className="text-xs">
          <DecisionPrompt
            {...props}
            decision={decision}
            questions={props.questions}
            briefing={props.briefing}
          />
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

/** Restarts a board loop that stopped after repeated errors. */
export function RestartLoopAction(props: WaitContext) {
  const gt = useGT();
  const command = useBoardCommand(props);
  if (!props.canOperate) return null;
  return (
    <span className="ms-1 inline-flex flex-col">
      <InlineButton
        disabled={command.busy}
        onClick={() => void command.run(ContextAgentCommand.cases.RestartLoop.make({}))}
      >
        {gt({ context: "restarts a context-agent board's stopped loop" })`Restart`}
      </InlineButton>
      {command.status}
    </span>
  );
}

/** Runs again the board checks that ended without a verdict. */
export function RecheckChecksAction(props: WaitContext) {
  const gt = useGT();
  const command = useBoardCommand(props);
  if (!props.canOperate) return null;
  return (
    <span className="ms-1 inline-flex flex-col">
      <InlineButton
        disabled={command.busy}
        onClick={() => void command.run(ContextAgentCommand.cases.RecheckChecks.make({}))}
      >
        {gt({ context: "runs unjudged context-agent board checks again" })`Check again`}
      </InlineButton>
      {command.status}
    </span>
  );
}

export function CardHoldAction(
  props: WaitContext & {
    readonly board: ContextAgentGoalBoard;
    readonly card: ContextAgentBoardCard;
  },
) {
  const gt = useGT();
  const command = useBoardCommand(props);
  if (!props.canOperate || !canToggleCardHold(props.board, props.card)) return null;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          size="xs"
          variant="outline"
          disabled={command.busy}
          onClick={() =>
            void command.run(
              props.card.held
                ? ContextAgentCommand.cases.ReleaseCard.make({ cardId: props.card.id })
                : ContextAgentCommand.cases.HoldCard.make({ cardId: props.card.id }),
            )
          }
        >
          {props.card.held
            ? gt({ context: "releases a hold on a context-agent board card" })`Release hold`
            : gt({ context: "puts a context-agent board card on hold" })`Put on hold`}
        </Button>
        {command.busy ? <Spinner size="xs" /> : null}
      </div>
      {command.status}
    </div>
  );
}
