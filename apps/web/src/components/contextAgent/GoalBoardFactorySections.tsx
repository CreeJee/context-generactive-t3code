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
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages } from "gt-react";
import {
  BookOpenIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  MessageCircleQuestionIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useState } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { cn } from "~/lib/utils";
import { contextAgentBoardEnvironment } from "../../state/contextAgentBoard";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";

/** The thread whose board a wait or factory section is on, and whether this client may act on it. */
export interface WaitContext {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly canOperate: boolean;
}

const isCommandError = Schema.is(ContextAgentCommandError);

/** Runs one command on the board, with whether it runs now and what became of the last one. */
export function useBoardCommand(context: WaitContext) {
  const m = useMessages();
  const send = useOrchestrationCommand(contextAgentBoardEnvironment.command, {
    reportFailure: false,
  });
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
      <p
        role="status"
        className={cn(
          "text-xs",
          BoardCommandOutcome.$is("Failed")(outcome) ? "text-destructive" : "text-muted-foreground",
        )}
      >
        {text}
      </p>
    );
  return { run, busy, status };
}

function CopyTextButton({ text, label }: { readonly text: string; readonly label: string }) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  return (
    <Button size="xs" variant="outline" onClick={() => copyToClipboard(text, undefined)}>
      {isCopied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
      {isCopied ? gt`Copied` : label}
    </Button>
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
    <ul className="flex flex-col gap-1 rounded-md border border-warning/40 bg-warning/5 px-2 py-1.5 text-xs text-warning-foreground">
      {conflicts.map((conflict, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- multiple conflicts may touch the same key
        <li key={`${conflict.key}-${index}`} className="flex items-start gap-1.5">
          <TriangleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <span>
            {ContextAgentWikiConflict.match(conflict, {
              OverlayOverlap: ({ kind, key }) =>
                gt`${{ kind: m(WIKI_ENTRY_KIND_LABELS[kind]) }} "${{ key }}" overlaps another active Goal's spec.`,
              BaseChanged: ({ kind, key, baseRevisionAtOpen, changedRevision }) =>
                gt`${{ kind: m(WIKI_ENTRY_KIND_LABELS[kind]) }} "${{ key }}" changed in the base wiki (r${{ from: baseRevisionAtOpen }} -> r${{ to: changedRevision }}).`,
            })}
          </span>
        </li>
      ))}
    </ul>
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
    <div data-wiki-spec-wait className="flex flex-col gap-1.5 text-xs">
      <p className="font-medium text-foreground/85">
        {gt`Review and approve the Goal's spec before cards run.`}
      </p>
      <p className="text-muted-foreground">
        {gt`Spec draft includes ${{ pages: changedPages }} domain pages and ${{ adrs: changedAdrs }} ADRs.`}
      </p>
      <WikiConflictList conflicts={wiki.conflicts} />
      {props.canOperate ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="xs"
            disabled={command.busy}
            onClick={() => void command.run(ContextAgentCommand.cases.ApproveWikiOverlay.make({}))}
          >
            {gt({ context: "locks a context-agent Goal's wiki spec (Checkpoint 1)" })`Approve spec`}
          </Button>
          {command.busy ? <Spinner size="xs" /> : null}
        </div>
      ) : null}
      {command.status}
    </div>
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
    <div
      data-pre-release-briefing
      className="flex flex-col gap-2 rounded-md border border-border/60 bg-background/60 p-2 text-xs"
    >
      <div className="flex flex-col gap-1">
        <p className="font-medium text-foreground/85">{gt`Wiki, ADR & glossary changes`}</p>
        {summaryMarkdown !== "" ? (
          <pre className="whitespace-pre-wrap wrap-anywhere font-sans text-xs text-muted-foreground">
            {summaryMarkdown}
          </pre>
        ) : review !== undefined ? (
          <p className="text-muted-foreground">
            {gt`${{ domain: review.domainChanges }} domain changes, ${{ adrs: review.adrChanges }} ADR changes, ${{ glossary: review.glossaryChanges }} glossary changes.`}
          </p>
        ) : (
          <p className="text-muted-foreground">{gt`No wiki changes.`}</p>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <p className="font-medium text-foreground/85">{gt`Questions & defaults`}</p>
        {questions === undefined ? (
          review === undefined ? (
            <p className="text-muted-foreground">{gt`No stakeholder questions.`}</p>
          ) : (
            <p className="text-muted-foreground">
              {gt`${{ count: review.unansweredDefaults }} built with default choices.`}
            </p>
          )
        ) : questions.questions.length === 0 ? (
          <p className="text-muted-foreground">{gt`No stakeholder questions.`}</p>
        ) : (
          <ul className="flex flex-col gap-1 text-muted-foreground">
            {defaults.map((question) => (
              <li key={question.questionId} className="wrap-anywhere">
                #{question.number} {question.question}
                {" -> "}
                {choiceLabelFor(question, question.defaultChoiceId)} (
                {gt({ context: "default choice of a stakeholder question" })`Default`}:{" "}
                {question.defaultRationale})
              </li>
            ))}
            {answered.map((question) => {
              const answer = question.answer;
              if (answer === null) return null;
              return (
                <li key={question.questionId} className="wrap-anywhere">
                  #{question.number} {question.question}
                  {" -> "}
                  {choiceLabelFor(question, answer.choiceId)} (
                  {m(QUESTION_RESOLUTION_LABELS[answer.resolution])})
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <p className="font-medium text-foreground/85">{gt`Agent assumptions`}</p>
        {assumptions.length === 0 ? (
          review !== undefined && review.assumptions > 0 ? (
            <p className="text-muted-foreground">
              {gt`${{ count: review.assumptions }} minor assumptions recorded.`}
            </p>
          ) : (
            <p className="text-muted-foreground">{gt`No minor assumptions recorded.`}</p>
          )
        ) : (
          <ul className="flex flex-col gap-1 text-muted-foreground">
            {assumptions.map((assumption) => (
              <li key={assumption.assumptionId} className="wrap-anywhere">
                <span className="font-medium text-foreground/80">{assumption.summary}</span>
                {": "}
                {assumption.rationale} ({m(ASSUMPTION_RECORDER_LABELS[assumption.recordedBy])}
                {assumption.cardId === null ? "" : ` · ${assumption.cardId}`})
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** Expandable Pre-Release Briefing shown alongside the board when no decision card embeds it. */
export function PreReleaseBriefingSection({
  briefing,
  questions,
}: {
  readonly briefing: ContextAgentPreReleaseBriefing;
  readonly questions?: ContextAgentGoalQuestions | undefined;
}) {
  const [open, setOpen] = useState(false);
  if (briefing.assumptions.length === 0 && briefing.summaryMarkdown.trim() === "") return null;
  const Chevron = open ? ChevronDownIcon : ChevronRightIcon;
  return (
    <section aria-labelledby="context-agent-board-briefing" className="px-1 pt-1">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex h-7 w-full items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <Chevron aria-hidden className="size-3.5 shrink-0" />
        <span id="context-agent-board-briefing" className="min-w-0 flex-1 truncate text-left">
          <T context="heading of the pre-release briefing on the Goal board">
            Pre-release briefing
          </T>
        </span>
        {briefing.assumptions.length === 0 ? null : (
          <span className="tabular-nums">{briefing.assumptions.length}</span>
        )}
      </button>
      {open ? (
        <div className="px-2 pt-1">
          <PreReleaseBriefingBlock briefing={briefing} questions={questions} />
        </div>
      ) : null}
    </section>
  );
}

const OVERLAY_STATUS_VARIANTS = {
  draft: "warning",
  approved: "info",
  promoted: "success",
  discarded: "secondary",
} as const;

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

  const RulesChevron = rulesOpen ? ChevronDownIcon : ChevronRightIcon;
  const AdrsChevron = adrsOpen ? ChevronDownIcon : ChevronRightIcon;
  const GlossaryChevron = glossaryOpen ? ChevronDownIcon : ChevronRightIcon;

  return (
    <section aria-labelledby="context-agent-board-wiki" data-board-wiki className="px-3 pt-1">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <BookOpenIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <h3
            id="context-agent-board-wiki"
            className="text-2xs font-medium text-muted-foreground select-none"
          >
            <T context="heading of a context-agent Goal's wiki and spec">Spec & wiki</T>
          </h3>
          {wiki.overlayStatus === null ? null : (
            <Badge size="sm" variant={OVERLAY_STATUS_VARIANTS[wiki.overlayStatus]}>
              {m(WIKI_OVERLAY_STATUS_LABELS[wiki.overlayStatus])}
            </Badge>
          )}
        </div>
        {props.canOperate && wiki.overlayStatus === "draft" ? (
          <Button
            size="xs"
            variant="outline"
            disabled={command.busy || !wiki.hasSpec}
            onClick={() => void command.run(ContextAgentCommand.cases.ApproveWikiOverlay.make({}))}
          >
            {gt({ context: "locks a context-agent Goal's wiki spec (Checkpoint 1)" })`Approve spec`}
          </Button>
        ) : props.canOperate && wiki.overlayStatus === "approved" ? (
          <Button
            size="xs"
            variant="ghost"
            disabled={command.busy}
            onClick={() => void command.run(ContextAgentCommand.cases.ReopenWikiOverlay.make({}))}
          >
            {gt({ context: "unlocks a Goal's approved wiki spec" })`Reopen spec`}
          </Button>
        ) : null}
      </div>
      {command.status}
      <div className="flex flex-col gap-1.5">
        <WikiConflictList conflicts={wiki.conflicts} />

        {wiki.domainPages.length === 0 ? null : (
          <div className="flex flex-col">
            <button
              type="button"
              aria-expanded={rulesOpen}
              onClick={() => setRulesOpen(!rulesOpen)}
              className="flex h-7 items-center gap-1.5 rounded-lg px-1 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              <RulesChevron aria-hidden className="size-3.5 shrink-0" />
              <span className="min-w-0 truncate">{gt`Domain rules`}</span>
              <span className="tabular-nums">{wiki.domainPages.length}</span>
            </button>
            {rulesOpen ? (
              <ul className="flex flex-col gap-2 ps-5 pt-1 text-xs">
                {wiki.domainPages.map((page) => (
                  <li key={page.slug} className="flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-foreground/90">{page.title}</span>
                      {page.fromOverlay ? (
                        <Badge size="sm" variant="info">{gt`Changed`}</Badge>
                      ) : null}
                    </div>
                    {page.summary === "" ? null : (
                      <p className="wrap-anywhere text-muted-foreground">{page.summary}</p>
                    )}
                    <ul className="flex flex-col gap-1 border-s border-border/60 ps-2">
                      {page.rules.map((rule) => (
                        <li key={rule.ruleId} className="flex flex-col gap-0.5">
                          <p className="wrap-anywhere text-foreground/85">
                            <span className="me-1 font-mono text-2xs text-muted-foreground">
                              {rule.ruleId}
                            </span>{" "}
                            {rule.body}
                          </p>
                          <p className="wrap-anywhere text-2xs text-muted-foreground">
                            {m(WIKI_PROVENANCE_LABELS[rule.provenance.source])}:{" "}
                            {rule.provenance.quote}
                            {rule.specAnchor === null
                              ? null
                              : ` · ${rule.specAnchor.specKind}:${rule.specAnchor.specRef}`}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        )}

        {wiki.adrs.length === 0 ? null : (
          <div className="flex flex-col">
            <button
              type="button"
              aria-expanded={adrsOpen}
              onClick={() => setAdrsOpen(!adrsOpen)}
              className="flex h-7 items-center gap-1.5 rounded-lg px-1 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              <AdrsChevron aria-hidden className="size-3.5 shrink-0" />
              <span className="min-w-0 truncate">{gt`ADRs`}</span>
              <span className="tabular-nums">{wiki.adrs.length}</span>
            </button>
            {adrsOpen ? (
              <ul className="flex flex-col gap-2 ps-5 pt-1 text-xs">
                {wiki.adrs.map((adr) => (
                  <li key={adr.adrId} className="flex flex-col gap-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-2xs text-muted-foreground">{adr.adrId}</span>
                      <span className="font-medium text-foreground/90">{adr.title}</span>
                      <Badge
                        size="sm"
                        variant={adr.status === "superseded" ? "warning" : "secondary"}
                      >
                        {adr.status === "superseded"
                          ? adr.supersededBy === null
                            ? gt`Superseded`
                            : gt`Superseded by ${{ id: adr.supersededBy }}`
                          : gt`Accepted`}
                      </Badge>
                      {adr.fromOverlay ? (
                        <Badge size="sm" variant="info">{gt`Changed`}</Badge>
                      ) : null}
                    </div>
                    <p className="wrap-anywhere text-muted-foreground">{adr.problem}</p>
                    <p className="wrap-anywhere text-foreground/85">{adr.decision}</p>
                    {adr.invariants.length === 0 ? null : (
                      <ul className="ms-4 list-disc text-2xs text-muted-foreground">
                        {adr.invariants.map((invariant, index) => (
                          // oxlint-disable-next-line react/no-array-index-key -- invariants have no stable id
                          <li key={index} className="wrap-anywhere">
                            {invariant}
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        )}

        {wiki.glossaryTerms.length === 0 ? null : (
          <div className="flex flex-col">
            <button
              type="button"
              aria-expanded={glossaryOpen}
              onClick={() => setGlossaryOpen(!glossaryOpen)}
              className="flex h-7 items-center gap-1.5 rounded-lg px-1 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              <GlossaryChevron aria-hidden className="size-3.5 shrink-0" />
              <span className="min-w-0 truncate">{gt`Glossary`}</span>
              <span className="tabular-nums">{wiki.glossaryTerms.length}</span>
            </button>
            {glossaryOpen ? (
              <ul className="flex flex-col gap-1.5 ps-5 pt-1 text-xs">
                {wiki.glossaryTerms.map((entry) => (
                  <li key={entry.domainTerm} className="flex flex-col gap-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-foreground/90">{entry.domainTerm}</span>
                      <span className="text-muted-foreground">{" ↔ "}</span>
                      <span className="font-mono text-foreground/85">{entry.codeTerm}</span>
                      {entry.fromOverlay ? (
                        <Badge size="sm" variant="info">{gt`Changed`}</Badge>
                      ) : null}
                    </div>
                    <p className="wrap-anywhere text-muted-foreground">{entry.meaning}</p>
                    {entry.forbiddenSynonyms.length === 0 ? null : (
                      <p className="text-2xs text-muted-foreground">
                        {gt`Avoid: ${{ terms: entry.forbiddenSynonyms.join(", ") }}`}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        )}
      </div>
    </section>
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
    <li
      data-stakeholder-question={question.questionId}
      className="flex flex-col gap-1.5 rounded-lg border border-border/60 bg-background/40 p-2.5 text-xs"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-mono text-2xs text-muted-foreground">#{question.number}</span>
        <span className="font-medium text-muted-foreground">{question.recipientRole}</span>
        <Badge size="sm" variant="outline">
          {m(QUESTION_ORIGIN_LABELS[question.origin])}
        </Badge>
        {question.answer === null ? null : (
          <Badge
            size="sm"
            variant={
              question.answer.resolution === "reconciling"
                ? "warning"
                : question.answer.resolution === "unapplied_post_merge"
                  ? "info"
                  : "success"
            }
          >
            {m(QUESTION_RESOLUTION_LABELS[question.answer.resolution])}
          </Badge>
        )}
      </div>

      <p className="font-medium wrap-anywhere text-foreground/90">{question.question}</p>
      {question.context === "" ? null : (
        <p className="wrap-anywhere text-muted-foreground">{question.context}</p>
      )}

      <ul className="flex flex-col gap-1">
        {question.choices.map((choice) => {
          const isDefault = choice.id === question.defaultChoiceId;
          const isSelected = activeChoiceId === choice.id;
          return (
            <li
              key={choice.id}
              className={cn(
                "flex flex-col gap-0.5 rounded-md border px-2 py-1",
                isSelected ? "border-ring bg-accent/35" : "border-border/50",
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                {props.canOperate ? (
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setChoiceDraft(choice.id)}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-medium text-foreground/90 outline-none focus-visible:underline"
                  >
                    <span>{choice.label}</span>
                  </button>
                ) : (
                  <span className="font-medium text-foreground/90">{choice.label}</span>
                )}
                {isDefault ? (
                  <Badge size="sm" variant="secondary">
                    {gt({ context: "default choice of a stakeholder question" })`Default`}
                  </Badge>
                ) : null}
              </div>
              <p className="wrap-anywhere text-2xs text-muted-foreground">
                {choice.experience} · {choice.buildCost}
              </p>
            </li>
          );
        })}
      </ul>

      <p className="text-2xs text-muted-foreground">
        {gt`Default rationale: ${{ rationale: question.defaultRationale }}`}
      </p>

      {question.answer === null ? null : (
        <div className="flex flex-col gap-1 rounded-md bg-muted/40 p-2">
          <p className="text-foreground/85">
            {gt`Recorded answer: ${{ choice: choiceLabelFor(question, question.answer.choiceId) }}`}
          </p>
          {question.answer.note === null ? null : (
            <p className="wrap-anywhere text-muted-foreground">{question.answer.note}</p>
          )}
          {question.answer.suggestedGoal === null ? null : (
            <div className="mt-0.5 border-s-2 border-info ps-2">
              <p className="font-medium text-info-foreground">{gt`Follow-up Goal suggested`}</p>
              <p className="wrap-anywhere text-foreground/90">
                {question.answer.suggestedGoal.statement}
              </p>
              <p className="wrap-anywhere text-muted-foreground">
                {question.answer.suggestedGoal.rationale}
              </p>
            </div>
          )}
        </div>
      )}

      {props.canOperate ? (
        <div className="flex flex-col gap-1.5 pt-0.5">
          <Input
            size="compact"
            value={noteValue}
            onChange={(event) => setNoteDraft(event.target.value)}
            placeholder={gt`Optional note for the team…`}
            aria-label={gt`Note for question #${{ number: question.number }}`}
          />
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="xs"
              variant="outline"
              disabled={command.busy || activeChoiceId.trim() === ""}
              onClick={() => {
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
            >
              {question.answer === null ? gt`Send answer` : gt`Update answer`}
            </Button>
            {command.busy ? <Spinner size="xs" /> : null}
          </div>
          {command.status}
        </div>
      ) : null}
    </li>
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
    <section
      aria-labelledby="context-agent-board-questions"
      data-board-questions
      className="flex flex-col gap-2 px-3 pt-1"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <MessageCircleQuestionIcon
            aria-hidden
            className="size-3.5 shrink-0 text-muted-foreground"
          />
          <h3
            id="context-agent-board-questions"
            className="text-2xs font-medium text-muted-foreground select-none"
          >
            <T context="heading of a context-agent Goal's stakeholder questions">
              Stakeholder questions
            </T>
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {questions.allCopyText === "" ? null : (
            <CopyTextButton text={questions.allCopyText} label={gt`Copy all`} />
          )}
          {questions.bundles.length > 1
            ? questions.bundles.map((bundle) => (
                <CopyTextButton
                  key={bundle.recipientRole}
                  text={bundle.copyText}
                  label={gt`Copy for ${{ role: bundle.recipientRole }}`}
                />
              ))
            : null}
        </div>
      </div>

      {questions.reconcilingCount === 0 ? null : (
        <p className="text-xs text-warning-foreground">
          {gt`${{ count: questions.reconcilingCount }} answers are still reconciling against cards.`}
        </p>
      )}

      <ul className="flex flex-col gap-2">
        {questions.questions.map((question) => (
          <QuestionRow key={question.questionId} {...props} question={question} />
        ))}
      </ul>
    </section>
  );
}
