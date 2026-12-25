import {
  ASSUMPTION_RECORDER_LABELS,
  BoardCommandOutcome,
  boardCommandOutcomeText,
  QUESTION_ORIGIN_LABELS,
  QUESTION_RESOLUTION_LABELS,
  WIKI_ENTRY_KIND_LABELS,
  WIKI_OVERLAY_STATUS_LABELS,
  WIKI_PROVENANCE_LABELS,
} from "@t3tools/client-runtime/context-agent-board-presentation";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import {
  ContextAgentCommand,
  ContextAgentCommandError,
  type ContextAgentGoalQuestions,
  type ContextAgentGoalWiki,
  type ContextAgentPreReleaseBriefing,
  type ContextAgentStakeholderQuestion,
  ContextAgentWikiConflict,
} from "@t3tools/contracts/contextAgentBoard";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { Pressable, TextInput, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { cn } from "../../../lib/cn";
import { copyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { contextAgentBoardEnvironment } from "../../../state/contextAgentBoard";
import { useAtomCommand } from "../../../state/use-atom-command";
import type { GoalBoardTarget } from "./goalBoardTarget";

/** The thread whose board a wait or factory section is on, and whether this client may act on it. */
export interface WaitContext extends GoalBoardTarget {
  readonly canOperate: boolean;
}

const isCommandError = Schema.is(ContextAgentCommandError);

/** Runs one command on the board, with whether it runs now and what became of the last one. */
export function useBoardCommand(context: WaitContext) {
  const m = useMessages();
  const send = useAtomCommand(contextAgentBoardEnvironment.command, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<BoardCommandOutcome | null>(null);
  const run = async (command: ContextAgentCommand): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    setOutcome(null);
    const result = await send({
      environmentId: context.environmentId,
      input: { threadId: context.threadId, command },
    });
    setBusy(false);
    if (AsyncResult.isSuccess(result)) {
      setOutcome(BoardCommandOutcome.Done({ result: result.value }));
      return true;
    }
    if (isAtomCommandInterrupted(result)) return false;
    const error = Option.getOrNull(Cause.findErrorOption(result.cause));
    setOutcome(BoardCommandOutcome.Failed({ reason: isCommandError(error) ? error.reason : null }));
    return false;
  };
  const text = outcome === null ? null : boardCommandOutcomeText(outcome, m);
  const status =
    text === null ? null : (
      <Text
        accessibilityLiveRegion="polite"
        className={cn(
          "text-xs",
          BoardCommandOutcome.$is("Failed")(outcome)
            ? "text-danger-foreground"
            : "text-foreground-muted",
        )}
      >
        {text}
      </Text>
    );
  return { run, busy, status };
}

export function AnswerRow(props: { readonly busy: boolean; readonly children: ReactNode }) {
  return (
    <View className="flex-row flex-wrap items-center gap-2">
      {props.children}
      {props.busy ? <AppActivityIndicator size="small" /> : null}
    </View>
  );
}

function FoldRow(props: {
  readonly label: string;
  readonly count: number;
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: props.open }}
      onPress={props.onToggle}
      className="min-h-9 flex-row items-center gap-1.5 active:opacity-70"
    >
      <SymbolView
        name={props.open ? "chevron.down" : "chevron.right"}
        size={11}
        tintColorClassName="accent-foreground-muted"
      />
      <Text className="min-w-0 shrink font-t3-medium text-xs text-foreground-secondary">
        {props.label}
      </Text>
      <Text className="text-xs tabular-nums text-foreground-muted">{props.count}</Text>
    </Pressable>
  );
}

function WikiConflictList({
  conflicts,
}: {
  readonly conflicts: ReadonlyArray<ContextAgentWikiConflict>;
}) {
  const gt = useGT();
  const m = useMessages();
  if (conflicts.length === 0) return null;
  return (
    <View className="gap-1 rounded-xl border border-warning-border bg-card-alt p-2.5">
      {conflicts.map((conflict, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- multiple conflicts may touch the same key
        <Text key={`${conflict.key}-${index}`} className="text-xs text-warning-foreground">
          {ContextAgentWikiConflict.match(conflict, {
            OverlayOverlap: ({ kind, key }) =>
              gt`${{ kind: m(WIKI_ENTRY_KIND_LABELS[kind]) }} "${{ key }}" overlaps another active Goal's spec.`,
            BaseChanged: ({ kind, key, baseRevisionAtOpen, changedRevision }) =>
              gt`${{ kind: m(WIKI_ENTRY_KIND_LABELS[kind]) }} "${{ key }}" changed in the base wiki (r${{ from: baseRevisionAtOpen }} -> r${{ to: changedRevision }}).`,
          })}
        </Text>
      ))}
    </View>
  );
}

/** Checkpoint ① prompt in WaitingSection before cards execute. */
export function WikiSpecWaitCard(props: WaitContext & { readonly wiki: ContextAgentGoalWiki }) {
  const { wiki } = props;
  const gt = useGT();
  const command = useBoardCommand(props);
  const changedPages = wiki.domainPages.filter((page) => page.fromOverlay).length;
  const changedAdrs = wiki.adrs.filter((adr) => adr.fromOverlay).length;
  return (
    <View className="gap-1.5">
      <Text className="font-t3-medium text-sm text-foreground">
        {gt`Review and approve the Goal's spec before cards run.`}
      </Text>
      <Text className="text-xs leading-normal text-foreground-muted">
        {gt`Spec draft includes ${{ pages: changedPages }} domain pages and ${{ adrs: changedAdrs }} ADRs.`}
      </Text>
      <WikiConflictList conflicts={wiki.conflicts} />
      {props.canOperate ? (
        <AnswerRow busy={command.busy}>
          <Button
            size="compact"
            tone="primary"
            label={gt({
              context: "locks a context-agent Goal's wiki spec (Checkpoint 1)",
            })`Approve spec`}
            disabled={command.busy}
            onPress={() => void command.run(ContextAgentCommand.cases.ApproveWikiOverlay.make({}))}
          />
        </AnswerRow>
      ) : null}
      {command.status}
    </View>
  );
}

function choiceLabelFor(question: ContextAgentStakeholderQuestion, choiceId: string): string {
  return question.choices.find((choice) => choice.id === choiceId)?.label ?? choiceId;
}

/** Checkpoint ② briefing without code diffs: wiki diff, questions/defaults, and minor assumptions. */
export function PreReleaseBriefingBlock({
  briefing,
  questions,
  review,
}: {
  readonly briefing?: ContextAgentPreReleaseBriefing | undefined;
  readonly questions?: ContextAgentGoalQuestions | undefined;
  readonly review?:
    | {
        readonly domainChanges: number;
        readonly adrChanges: number;
        readonly glossaryChanges: number;
        readonly unansweredDefaults: number;
        readonly assumptions: number;
      }
    | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const defaults = questions?.questions.filter((question) => question.answer === null) ?? [];
  const answered = questions?.questions.filter((question) => question.answer !== null) ?? [];
  const assumptions = briefing?.assumptions ?? [];
  const summaryMarkdown = briefing?.summaryMarkdown.trim() ?? "";

  return (
    <View className="gap-2.5 rounded-xl border border-border/60 bg-subtle p-3">
      <View className="gap-1">
        <Text className="font-t3-medium text-xs text-foreground">
          {gt`Wiki, ADR & glossary changes`}
        </Text>
        {summaryMarkdown !== "" ? (
          <Text selectable className="text-xs leading-normal text-foreground-muted">
            {summaryMarkdown}
          </Text>
        ) : review !== undefined ? (
          <Text className="text-xs text-foreground-muted">
            {gt`${{ domain: review.domainChanges }} domain changes, ${{ adrs: review.adrChanges }} ADR changes, ${{ glossary: review.glossaryChanges }} glossary changes.`}
          </Text>
        ) : (
          <Text className="text-xs text-foreground-muted">{gt`No wiki changes.`}</Text>
        )}
      </View>

      <View className="gap-1">
        <Text className="font-t3-medium text-xs text-foreground">{gt`Questions & defaults`}</Text>
        {questions === undefined ? (
          review === undefined ? (
            <Text className="text-xs text-foreground-muted">{gt`No stakeholder questions.`}</Text>
          ) : (
            <Text className="text-xs text-foreground-muted">
              {gt`${{ count: review.unansweredDefaults }} built with default choices.`}
            </Text>
          )
        ) : questions.questions.length === 0 ? (
          <Text className="text-xs text-foreground-muted">{gt`No stakeholder questions.`}</Text>
        ) : (
          <View className="gap-1">
            {defaults.map((question) => (
              <Text key={question.questionId} selectable className="text-xs text-foreground-muted">
                #{question.number} {question.question}
                {" -> "}
                {choiceLabelFor(question, question.defaultChoiceId)} (
                {gt({ context: "default choice of a stakeholder question" })`Default`}:{" "}
                {question.defaultRationale})
              </Text>
            ))}
            {answered.map((question) => {
              const answer = question.answer;
              if (answer === null) return null;
              return (
                <Text
                  key={question.questionId}
                  selectable
                  className="text-xs text-foreground-muted"
                >
                  {`#${question.number} ${question.question} -> ${choiceLabelFor(question, answer.choiceId)} (${m(QUESTION_RESOLUTION_LABELS[answer.resolution])})`}
                </Text>
              );
            })}
          </View>
        )}
      </View>

      <View className="gap-1">
        <Text className="font-t3-medium text-xs text-foreground">{gt`Agent assumptions`}</Text>
        {assumptions.length === 0 ? (
          review !== undefined && review.assumptions > 0 ? (
            <Text className="text-xs text-foreground-muted">
              {gt`${{ count: review.assumptions }} minor assumptions recorded.`}
            </Text>
          ) : (
            <Text className="text-xs text-foreground-muted">
              {gt`No minor assumptions recorded.`}
            </Text>
          )
        ) : (
          <View className="gap-1">
            {assumptions.map((assumption) => (
              <Text
                key={assumption.assumptionId}
                selectable
                className="text-xs leading-normal text-foreground-muted"
              >
                <Text className="font-t3-medium text-foreground">{assumption.summary}</Text>
                {`: ${assumption.rationale} (${m(ASSUMPTION_RECORDER_LABELS[assumption.recordedBy])}${assumption.cardId === null ? "" : ` · ${assumption.cardId}`})`}
              </Text>
            ))}
          </View>
        )}
      </View>
    </View>
  );
}

/** Expandable Pre-Release Briefing shown on the mobile sheet when no decision card embeds it. */
export function PreReleaseBriefingSection({
  briefing,
  questions,
}: {
  readonly briefing: ContextAgentPreReleaseBriefing;
  readonly questions?: ContextAgentGoalQuestions | undefined;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  if (briefing.assumptions.length === 0 && briefing.summaryMarkdown.trim() === "") return null;
  return (
    <View className="gap-1">
      <FoldRow
        label={gt({
          context: "heading of the pre-release briefing on the Goal board",
        })`Pre-release briefing`}
        count={briefing.assumptions.length}
        open={open}
        onToggle={() => setOpen(!open)}
      />
      {open ? <PreReleaseBriefingBlock briefing={briefing} questions={questions} /> : null}
    </View>
  );
}

/** Goal's domain rules, ADRs, glossary, conflicts, and Checkpoint ① approve/reopen controls. */
export function WikiSection(props: WaitContext & { readonly wiki: ContextAgentGoalWiki }) {
  const { wiki } = props;
  const gt = useGT();
  const m = useMessages();
  const command = useBoardCommand(props);
  const [rulesOpen, setRulesOpen] = useState(wiki.overlayStatus === "draft");
  const [adrsOpen, setAdrsOpen] = useState(false);
  const [glossaryOpen, setGlossaryOpen] = useState(false);

  if (
    wiki.overlayStatus === null &&
    wiki.domainPages.length === 0 &&
    wiki.adrs.length === 0 &&
    wiki.glossaryTerms.length === 0
  ) {
    return null;
  }

  return (
    <View className="gap-2">
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <View className="flex-row items-center gap-2">
          <Text
            accessibilityRole="header"
            className="font-t3-bold text-2xs uppercase tracking-[1.1px] text-foreground-secondary"
          >
            <T context="heading of a context-agent Goal's wiki and spec">Spec & wiki</T>
          </Text>
          {wiki.overlayStatus === null ? null : (
            <Text className="text-xs text-foreground-muted">
              {m(WIKI_OVERLAY_STATUS_LABELS[wiki.overlayStatus])}
            </Text>
          )}
        </View>
        {props.canOperate && wiki.overlayStatus === "draft" ? (
          <Button
            size="compact"
            tone="primary"
            label={gt({
              context: "locks a context-agent Goal's wiki spec (Checkpoint 1)",
            })`Approve spec`}
            disabled={command.busy || !wiki.hasSpec}
            onPress={() => void command.run(ContextAgentCommand.cases.ApproveWikiOverlay.make({}))}
          />
        ) : props.canOperate && wiki.overlayStatus === "approved" ? (
          <Button
            size="compact"
            tone="secondary"
            label={gt({ context: "unlocks a Goal's approved wiki spec" })`Reopen spec`}
            disabled={command.busy}
            onPress={() => void command.run(ContextAgentCommand.cases.ReopenWikiOverlay.make({}))}
          />
        ) : null}
      </View>
      {command.status}
      <WikiConflictList conflicts={wiki.conflicts} />

      {wiki.domainPages.length === 0 ? null : (
        <View className="gap-1">
          <FoldRow
            label={gt`Domain rules`}
            count={wiki.domainPages.length}
            open={rulesOpen}
            onToggle={() => setRulesOpen(!rulesOpen)}
          />
          {rulesOpen ? (
            <View className="gap-2 pl-4">
              {wiki.domainPages.map((page) => (
                <View key={page.slug} className="gap-1">
                  <Text className="font-t3-medium text-xs text-foreground">
                    {page.title}
                    {page.fromOverlay ? " · " : null}
                    {page.fromOverlay ? gt`Changed` : null}
                  </Text>
                  {page.summary === "" ? null : (
                    <Text className="text-xs text-foreground-muted">{page.summary}</Text>
                  )}
                  {page.rules.map((rule) => (
                    <View key={rule.ruleId} className="gap-0.5 border-l border-border pl-2">
                      <Text selectable className="text-xs text-foreground">
                        <Text className="font-mono text-2xs text-foreground-muted">
                          {rule.ruleId}{" "}
                        </Text>
                        {rule.body}
                      </Text>
                      <Text className="text-2xs text-foreground-muted">
                        {`${m(WIKI_PROVENANCE_LABELS[rule.provenance.source])}: ${rule.provenance.quote}${rule.specAnchor === null ? "" : ` · ${rule.specAnchor.specKind}:${rule.specAnchor.specRef}`}`}
                      </Text>
                    </View>
                  ))}
                </View>
              ))}
            </View>
          ) : null}
        </View>
      )}

      {wiki.adrs.length === 0 ? null : (
        <View className="gap-1">
          <FoldRow
            label={gt`ADRs`}
            count={wiki.adrs.length}
            open={adrsOpen}
            onToggle={() => setAdrsOpen(!adrsOpen)}
          />
          {adrsOpen ? (
            <View className="gap-2 pl-4">
              {wiki.adrs.map((adr) => (
                <View key={adr.adrId} className="gap-0.5">
                  <Text className="font-t3-medium text-xs text-foreground">
                    <Text className="font-mono text-2xs text-foreground-muted">{adr.adrId} </Text>
                    {adr.title}
                    {" · "}
                    {adr.status === "superseded"
                      ? adr.supersededBy === null
                        ? gt`Superseded`
                        : gt`Superseded by ${{ id: adr.supersededBy }}`
                      : gt`Accepted`}
                    {adr.fromOverlay ? " · " : null}
                    {adr.fromOverlay ? gt`Changed` : null}
                  </Text>
                  <Text className="text-xs text-foreground-muted">{adr.problem}</Text>
                  <Text className="text-xs text-foreground">{adr.decision}</Text>
                  {adr.invariants.map((invariant, index) => (
                    // oxlint-disable-next-line react/no-array-index-key -- invariants have no stable id
                    <Text key={index} className="text-2xs text-foreground-muted">
                      {`• ${invariant}`}
                    </Text>
                  ))}
                </View>
              ))}
            </View>
          ) : null}
        </View>
      )}

      {wiki.glossaryTerms.length === 0 ? null : (
        <View className="gap-1">
          <FoldRow
            label={gt`Glossary`}
            count={wiki.glossaryTerms.length}
            open={glossaryOpen}
            onToggle={() => setGlossaryOpen(!glossaryOpen)}
          />
          {glossaryOpen ? (
            <View className="gap-1.5 pl-4">
              {wiki.glossaryTerms.map((entry) => (
                <View key={entry.domainTerm} className="gap-0.5">
                  <Text className="font-t3-medium text-xs text-foreground">
                    {entry.domainTerm}
                    {" ↔ "}
                    <Text className="font-mono">{entry.codeTerm}</Text>
                    {entry.fromOverlay ? " · " : null}
                    {entry.fromOverlay ? gt`Changed` : null}
                  </Text>
                  <Text className="text-xs text-foreground-muted">{entry.meaning}</Text>
                  {entry.forbiddenSynonyms.length === 0 ? null : (
                    <Text className="text-2xs text-foreground-muted">
                      {gt`Avoid: ${{ terms: entry.forbiddenSynonyms.join(", ") }}`}
                    </Text>
                  )}
                </View>
              ))}
            </View>
          ) : null}
        </View>
      )}
    </View>
  );
}

function QuestionRow(props: WaitContext & { readonly question: ContextAgentStakeholderQuestion }) {
  const { question } = props;
  const gt = useGT();
  const m = useMessages();
  const command = useBoardCommand(props);
  const [choiceDraft, setChoiceDraft] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState<string | null>(null);
  const activeChoiceId = choiceDraft ?? question.answer?.choiceId ?? question.defaultChoiceId;
  const noteValue = noteDraft ?? question.answer?.note ?? "";

  return (
    <View className="gap-2 rounded-2xl border border-border bg-card-alt p-3">
      <View className="flex-row flex-wrap items-center gap-1.5">
        <Text className="font-mono text-2xs text-foreground-muted">#{question.number}</Text>
        <Text className="font-t3-medium text-xs text-foreground-secondary">
          {question.recipientRole}
        </Text>
        <Text className="text-2xs text-foreground-muted">
          {m(QUESTION_ORIGIN_LABELS[question.origin])}
        </Text>
        {question.answer === null ? null : (
          <Text className="text-2xs text-warning-foreground">
            {m(QUESTION_RESOLUTION_LABELS[question.answer.resolution])}
          </Text>
        )}
      </View>

      <Text selectable className="font-t3-medium text-sm text-foreground">
        {question.question}
      </Text>
      {question.context === "" ? null : (
        <Text selectable className="text-xs leading-normal text-foreground-muted">
          {question.context}
        </Text>
      )}

      <View className="gap-1.5">
        {question.choices.map((choice) => {
          const isDefault = choice.id === question.defaultChoiceId;
          const isSelected = activeChoiceId === choice.id;
          return (
            <Pressable
              key={choice.id}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              disabled={!props.canOperate}
              onPress={() => {
                if (props.canOperate) setChoiceDraft(choice.id);
              }}
              className={cn(
                "gap-0.5 rounded-xl border px-2.5 py-2",
                isSelected ? "border-focus bg-subtle" : "border-border",
              )}
            >
              <Text className="font-t3-medium text-xs text-foreground">
                {choice.label}
                {isDefault ? " · " : null}
                {isDefault
                  ? gt({ context: "default choice of a stakeholder question" })`Default`
                  : null}
              </Text>
              <Text className="text-2xs text-foreground-muted">
                {`${choice.experience} · ${choice.buildCost}`}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <Text className="text-2xs text-foreground-muted">
        {gt`Default rationale: ${{ rationale: question.defaultRationale }}`}
      </Text>

      {question.answer === null ? null : (
        <View className="gap-1 rounded-xl bg-subtle p-2.5">
          <Text className="text-xs text-foreground">
            {gt`Recorded answer: ${{ choice: choiceLabelFor(question, question.answer.choiceId) }}`}
          </Text>
          {question.answer.note === null ? null : (
            <Text selectable className="text-xs text-foreground-muted">
              {question.answer.note}
            </Text>
          )}
          {question.answer.suggestedGoal === null ? null : (
            <View className="border-l-2 border-focus pl-2">
              <Text className="font-t3-medium text-xs text-foreground">
                {gt`Follow-up Goal suggested`}
              </Text>
              <Text selectable className="text-xs text-foreground">
                {question.answer.suggestedGoal.statement}
              </Text>
              <Text selectable className="text-xs text-foreground-muted">
                {question.answer.suggestedGoal.rationale}
              </Text>
            </View>
          )}
        </View>
      )}

      {props.canOperate ? (
        <View className="gap-2">
          <TextInput
            value={noteValue}
            onChangeText={setNoteDraft}
            placeholder={gt`Optional note for the team…`}
            accessibilityLabel={gt`Note for question #${{ number: question.number }}`}
            className="min-h-9 rounded-xl border border-input-border bg-input px-3 py-1.5 text-xs text-foreground"
          />
          <AnswerRow busy={command.busy}>
            <Button
              size="compact"
              tone="secondary"
              label={question.answer === null ? gt`Send answer` : gt`Update answer`}
              disabled={command.busy || activeChoiceId.trim() === ""}
              onPress={() => {
                const trimmedNote = noteValue.trim();
                void command
                  .run(
                    ContextAgentCommand.cases.AnswerStakeholderQuestion.make({
                      questionId: question.questionId,
                      choiceId: activeChoiceId,
                      ...(trimmedNote === "" ? {} : { note: trimmedNote }),
                    }),
                  )
                  .then((ok) => {
                    if (!ok) return;
                    setChoiceDraft(null);
                    setNoteDraft(null);
                  });
              }}
            />
          </AnswerRow>
          {command.status}
        </View>
      ) : null}
    </View>
  );
}

/** Numbered self-contained stakeholder questions with role copy bundles and 4-A answer inputs. */
export function QuestionsSection(
  props: WaitContext & { readonly questions: ContextAgentGoalQuestions },
) {
  const { questions } = props;
  const gt = useGT();
  if (questions.questions.length === 0) return null;

  return (
    <View className="gap-2.5">
      <Text
        accessibilityRole="header"
        className="font-t3-bold text-2xs uppercase tracking-[1.1px] text-foreground-secondary"
      >
        <T context="heading of a context-agent Goal's stakeholder questions">
          Stakeholder questions
        </T>
      </Text>
      <View className="flex-row flex-wrap items-center gap-2">
        {questions.allCopyText === "" ? null : (
          <Button
            size="compact"
            tone="secondary"
            label={gt`Copy all`}
            onPress={() =>
              copyTextWithHaptic(questions.allCopyText, {
                target: "stakeholder questions",
                feedback: "selection",
              })
            }
          />
        )}
        {questions.bundles.length > 1
          ? questions.bundles.map((bundle) => (
              <Button
                key={bundle.recipientRole}
                size="compact"
                tone="secondary"
                label={gt`Copy for ${{ role: bundle.recipientRole }}`}
                onPress={() =>
                  copyTextWithHaptic(bundle.copyText, {
                    target: bundle.recipientRole,
                    feedback: "selection",
                  })
                }
              />
            ))
          : null}
      </View>
      {questions.reconcilingCount === 0 ? null : (
        <Text className="text-xs text-warning-foreground">
          {gt`${{ count: questions.reconcilingCount }} answers are still reconciling against cards.`}
        </Text>
      )}
      {questions.questions.map((question) => (
        <QuestionRow key={question.questionId} {...props} question={question} />
      ))}
    </View>
  );
}
