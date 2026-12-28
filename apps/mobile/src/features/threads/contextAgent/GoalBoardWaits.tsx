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
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { Button } from "../../../components/ui/Button";
import {
  AnswerRow,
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
    <View className="gap-1.5">
      <Text selectable className="text-xs leading-normal text-foreground-muted">
        {decisionDetailText(question, m)}
      </Text>
      {specCheck === null ? null : (
        <View className="gap-1 rounded-xl border border-border/60 bg-subtle p-2.5">
          {specCheck.specSummary === "" ? null : (
            <Text selectable className="text-xs text-foreground">
              {gt`Spec:`} {specCheck.specSummary}
            </Text>
          )}
          {specCheck.extractedSignature === "" ? null : (
            <Text selectable className="font-mono text-2xs text-foreground">
              {specCheck.extractedSignature}
            </Text>
          )}
        </View>
      )}
      {preRelease === null ? null : (
        <PreReleaseBriefingBlock briefing={briefing} questions={questions} review={preRelease} />
      )}
    </View>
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
      {props.canOperate ? (
        <AnswerRow busy={command.busy}>
          {decision.choices.map((choice) => (
            <Button
              key={choice}
              size="compact"
              tone="secondary"
              label={m(decisionChoiceLabel(kind, choice))}
              disabled={command.busy}
              onPress={() =>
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
            />
          ))}
        </AnswerRow>
      ) : null}
      {command.status}
    </View>
  );
}

/** Why a card waits for approval, as the reviewer put it, with Approve and Cancel. */
export function CardApprovalPrompt(props: WaitContext & { readonly card: ContextAgentBoardCard }) {
  const { card } = props;
  const gt = useGT();
  const command = useBoardCommand(props);
  const review = card.approval?.review ?? null;
  return (
    <View className="gap-1.5">
      <Text className="font-t3-medium text-sm text-foreground">
        {gt`The planner added this card while the board ran; it waits for your approval.`}
      </Text>
      {review === null ? null : (
        <Text selectable className="text-xs leading-normal text-foreground-muted">
          {review.decision === "block"
            ? gt`The reviewer would block it: ${{ reason: review.reason }}`
            : gt`The reviewer asks you to decide: ${{ reason: review.reason }}`}
        </Text>
      )}
      {props.canOperate ? (
        <AnswerRow busy={command.busy}>
          <Button
            size="compact"
            tone="primary"
            label={gt({ context: "lets a context-agent card the planner added run" })`Approve`}
            disabled={command.busy}
            onPress={() =>
              void command.run(ContextAgentCommand.cases.ApproveCard.make({ cardId: card.id }))
            }
          />
          <Button
            size="compact"
            tone="secondary"
            label={gt({ context: "refuses a context-agent card the planner added" })`Cancel card`}
            disabled={command.busy}
            onPress={() =>
              void command.run(ContextAgentCommand.cases.CancelCard.make({ cardId: card.id }))
            }
          />
        </AnswerRow>
      ) : null}
      {command.status}
    </View>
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
    <View className="flex-row gap-2">
      <SymbolView
        name="exclamationmark.shield"
        size={14}
        tintColorClassName="accent-warning-foreground"
      />
      <View className="min-w-0 flex-1 gap-1">
        <Text className="text-sm text-foreground">
          <Text className="font-t3-medium">
            {props.agent === null ? approval.subagentId : cardAgentTitle(props.agent, m)}
          </Text>
          {" · "}
          <Text className="font-mono text-xs">{approval.toolName}</Text>
        </Text>
        <Text selectable className="font-mono text-xs text-foreground-muted">
          {approval.detail}
        </Text>
        <Text className="text-xs leading-normal text-foreground-muted">
          {approval.askedBy === "every_call"
            ? gt`This tool asks on every call.`
            : gt`The review was unsure: ${{ reason: approval.reason }}`}
        </Text>
        {props.canOperate ? (
          <AnswerRow busy={command.busy}>
            <Button
              size="compact"
              tone="primary"
              label={gt({ context: "lets a context-agent agent's tool call run" })`Allow`}
              disabled={command.busy}
              onPress={() =>
                void command.run(
                  ContextAgentCommand.cases.AnswerApproval.make({
                    approvalId: approval.id,
                    approved: true,
                  }),
                )
              }
            />
            <Button
              size="compact"
              tone="secondary"
              label={gt({ context: "refuses a context-agent agent's tool call" })`Deny`}
              disabled={command.busy}
              onPress={() =>
                void command.run(
                  ContextAgentCommand.cases.AnswerApproval.make({
                    approvalId: approval.id,
                    approved: false,
                  }),
                )
              }
            />
          </AnswerRow>
        ) : null}
        {command.status}
      </View>
    </View>
  );
}

function StagedPlanWaitCard(props: WaitContext) {
  const gt = useGT();
  const command = useBoardCommand(props);
  return (
    <View className="gap-1.5">
      <Text className="font-t3-medium text-sm text-foreground">
        {gt`The Plan is ready for your review before cards start.`}
      </Text>
      <Text className="text-xs leading-normal text-foreground-muted">
        {gt`Hold or inspect cards below, then start the board when ready.`}
      </Text>
      {props.canOperate ? (
        <AnswerRow busy={command.busy}>
          <Button
            size="compact"
            tone="primary"
            label={gt({
              context: "approves a staged Plan and starts the context-agent board",
            })`Start board`}
            disabled={command.busy}
            onPress={() => void command.run(ContextAgentCommand.cases.StartBoard.make({}))}
          />
        </AnswerRow>
      ) : null}
      {command.status}
    </View>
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
    <View className="gap-3 rounded-[20px] border border-warning-border bg-card-alt p-4">
      <Text
        accessibilityRole="header"
        className="font-t3-bold text-2xs uppercase tracking-[1.1px] text-foreground-secondary"
      >
        {gt({ context: "heading of what a context-agent Goal asks a person" })`Waiting for you`}
      </Text>
      {specWaiting && props.wiki !== undefined ? (
        <WikiSpecWaitCard {...props} wiki={props.wiki} />
      ) : null}
      {stagedWaiting ? <StagedPlanWaitCard {...props} /> : null}
      {props.decisions.map((decision) => (
        <DecisionPrompt
          key={decision.requestId}
          {...props}
          decision={decision}
          questions={props.questions}
          briefing={props.briefing}
        />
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

/** Restarts a board loop that stopped after repeated errors. */
export function RestartLoopAction(props: WaitContext) {
  const gt = useGT();
  const command = useBoardCommand(props);
  if (!props.canOperate) return null;
  return (
    <View className="items-start gap-1">
      <Button
        size="compact"
        tone="secondary"
        label={gt({ context: "restarts a context-agent board's stopped loop" })`Restart`}
        loading={command.busy}
        onPress={() => void command.run(ContextAgentCommand.cases.RestartLoop.make({}))}
      />
      {command.status}
    </View>
  );
}

/** Runs again the board checks that ended without a verdict. */
export function RecheckChecksAction(props: WaitContext) {
  const gt = useGT();
  const command = useBoardCommand(props);
  if (!props.canOperate) return null;
  return (
    <View className="items-start gap-1">
      <Button
        size="compact"
        tone="secondary"
        label={gt({ context: "runs unjudged context-agent board checks again" })`Check again`}
        loading={command.busy}
        onPress={() => void command.run(ContextAgentCommand.cases.RecheckChecks.make({}))}
      />
      {command.status}
    </View>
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
    <View className="gap-1">
      <AnswerRow busy={command.busy}>
        <Button
          size="compact"
          tone="secondary"
          label={
            props.card.held
              ? gt({ context: "releases a hold on a context-agent board card" })`Release hold`
              : gt({ context: "puts a context-agent board card on hold" })`Put on hold`
          }
          disabled={command.busy}
          onPress={() =>
            void command.run(
              props.card.held
                ? ContextAgentCommand.cases.ReleaseCard.make({ cardId: props.card.id })
                : ContextAgentCommand.cases.HoldCard.make({ cardId: props.card.id }),
            )
          }
        />
      </AnswerRow>
      {command.status}
    </View>
  );
}
