import {
  QUESTION_ORIGIN_LABELS,
  QUESTION_RESOLUTION_LABELS,
  WIKI_PROVENANCE_LABELS,
} from "@t3tools/client-runtime/context-agent-board-presentation";
import {
  type OpenVocabularyTerm,
  pendingWikiChanges,
  questionNeedsAttention,
  vocabularyEntries,
  wikiMarkdown,
} from "@t3tools/client-runtime/context-agent-wiki";
import {
  type ContextAgentAppSettings,
  type ContextAgentChallengedProvenance,
  type ContextAgentProjectQuestion,
  ContextAgentProjectWikiResult,
} from "@t3tools/contracts/contextAgentSettings";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react";
import { CheckIcon, CopyIcon, RefreshCwIcon, SearchIcon, TriangleAlertIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { contextAgentSettingsEnvironment } from "../../state/contextAgentSettings";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { ContextAgentEvidenceSheet } from "./ContextAgentEvidenceSheet";
import { ContextAgentVocabulary } from "./ContextAgentVocabulary";
import { type ContextAgentProjectTarget, useKnowledgeJobs } from "./contextAgentKnowledgeJobs";
import { ContextAgentProjectRow, useContextAgentProject } from "./ContextAgentProjectRow";
import { toastCommandFailure } from "./contextAgentSettingsControls";
import { PendingWikiChanges, WikiCompileRow, WikiHistorySection } from "./ContextAgentWikiChanges";
import { SettingsSection } from "./settingsLayout";

type WikiTab = "documents" | "decisions" | "vocabulary" | "questions";

const isAvailableWiki = ContextAgentProjectWikiResult.guards.Available;
const isUnsupportedWiki = ContextAgentProjectWikiResult.guards.Unsupported;

function CopyButton({ text, label }: { readonly text: string; readonly label: string }) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  return (
    <Button size="xs" variant="outline" onClick={() => copyToClipboard(text, undefined)}>
      {isCopied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
      {isCopied ? gt`Copied` : label}
    </Button>
  );
}

function ProvenanceLine(props: {
  readonly source: "user" | "memory" | "code_confirmed";
  readonly quote: string;
  readonly nodeId?: string | undefined;
  readonly challenged: ContextAgentChallengedProvenance | undefined;
  readonly onInspectEvidence: (nodeId: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <div className="flex flex-col gap-1 text-xs">
      <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
        <Badge variant="outline" size="sm">
          {m(WIKI_PROVENANCE_LABELS[props.source])}
        </Badge>
        {props.quote ? <span className="italic">“{props.quote}”</span> : null}
        {props.nodeId ? (
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              if (props.nodeId) props.onInspectEvidence(props.nodeId);
            }}
          >
            <SearchIcon aria-hidden />
            {gt`Inspect evidence & trace`}
          </Button>
        ) : null}
      </div>
      {props.challenged ? (
        <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-warning/40 bg-warning/5 px-2 py-1 text-warning-foreground">
          <TriangleAlertIcon className="size-3.5 shrink-0" aria-hidden />
          <span>
            {gt`Backing memory was corrected or retracted`} ({props.challenged.appliedCount}{" "}
            {gt`applied`}, {props.challenged.unconfirmedCount} {gt`unconfirmed`})
            {props.challenged.latestReason ? `: ${props.challenged.latestReason}` : ""}
          </span>
        </div>
      ) : null}
    </div>
  );
}

function ProjectQuestionCard(props: {
  readonly entry: ContextAgentProjectQuestion;
  readonly highlighted: boolean;
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly onJumpRule: (ruleKey: string) => void;
  readonly onAnswered: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, instanceId } = props;
  const sendAnswer = useAtomCommand(contextAgentSettingsEnvironment.answerProjectQuestion, {
    reportFailure: false,
  });
  const { question } = props.entry;
  const [answering, setAnswering] = useState(false);
  const [selectedChoice, setSelectedChoice] = useState(
    question.answer?.choiceId ?? question.defaultChoiceId,
  );
  const [note, setNote] = useState(question.answer?.note ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [suggestedFollowUp, setSuggestedFollowUp] = useState<{
    readonly statement: string;
    readonly rationale: string;
  } | null>(question.answer?.suggestedGoal ?? null);

  const resolution = question.answer?.resolution ?? null;
  const badgeVariant: "warning" | "error" | "success" | "secondary" =
    resolution === null
      ? "warning"
      : resolution === "reconciling"
        ? "warning"
        : resolution === "unapplied_post_merge"
          ? "error"
          : "success";

  const statusText =
    resolution === null
      ? gt`Unanswered · running on default`
      : m(QUESTION_RESOLUTION_LABELS[resolution]);

  const submit = async () => {
    if (props.entry.sessionId === null || submitting) return;
    setSubmitting(true);
    const result = await sendAnswer({
      environmentId,
      input: {
        instanceId,
        sessionId: props.entry.sessionId,
        questionId: question.questionId,
        choiceId: selectedChoice,
        ...(note.trim().length > 0 ? { note: note.trim() } : {}),
      },
    });
    setSubmitting(false);
    if (AsyncResult.isSuccess(result)) {
      setAnswering(false);
      setSuggestedFollowUp(result.value.suggestedGoal);
      toastManager.add({
        title: gt`Answer saved`,
        type: "success",
      });
      props.onAnswered();
      return;
    }
    toastCommandFailure(result, gt`Could not save the answer`, m);
  };

  return (
    <div
      className={
        props.highlighted
          ? "flex flex-col gap-2 rounded-lg border border-ring bg-accent/25 p-3"
          : "flex flex-col gap-2 rounded-lg border border-border/70 bg-background/60 p-3"
      }
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="outline" size="sm">
            {question.recipientRole}
          </Badge>
          <Badge variant="secondary" size="sm">
            {m(QUESTION_ORIGIN_LABELS[question.origin])}
          </Badge>
          <Badge variant={badgeVariant} size="sm">
            {statusText}
          </Badge>
          <span className="text-xs text-muted-foreground">
            {props.entry.sessionTitle ?? props.entry.goalInstanceId}
          </span>
        </div>
        {props.entry.sessionId !== null ? (
          <Button size="xs" variant="outline" onClick={() => setAnswering((open) => !open)}>
            {answering ? gt`Cancel` : question.answer === null ? gt`Answer` : gt`Update answer`}
          </Button>
        ) : null}
      </div>

      <p className="text-sm font-medium text-foreground">
        #{question.number} {question.question}
      </p>
      {question.context ? (
        <p className="text-xs text-muted-foreground">{question.context}</p>
      ) : null}

      <div className="grid gap-1.5 sm:grid-cols-2">
        {question.choices.map((choice) => {
          const isChosen = question.answer?.choiceId === choice.id;
          const isDefault = question.defaultChoiceId === choice.id;
          return (
            <div
              key={choice.id}
              className="flex flex-col gap-0.5 rounded-md border border-border/60 bg-muted/20 p-2 text-xs"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-medium text-foreground">{choice.label}</span>
                {isChosen ? (
                  <Badge variant="success" size="sm">
                    {gt`Selected`}
                  </Badge>
                ) : null}
                {isDefault ? (
                  <Badge variant="secondary" size="sm">
                    {gt`Default`}
                  </Badge>
                ) : null}
              </div>
              <p className="text-muted-foreground">
                {gt`Experience`}: {choice.experience}
              </p>
              <p className="text-muted-foreground">
                {gt`Build cost`}: {choice.buildCost}
              </p>
            </div>
          );
        })}
      </div>

      {question.defaultRationale ? (
        <p className="text-xs text-muted-foreground">
          {gt`Default rationale`}: {question.defaultRationale}
        </p>
      ) : null}

      {question.answer?.note ? (
        <p className="text-xs text-foreground/90">
          {gt`Answer note`}: {question.answer.note}
        </p>
      ) : null}

      {question.affectedRuleIds.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted-foreground">{gt`Affected rules`}:</span>
          {question.affectedRuleIds.map((ruleKey) => (
            <Button
              key={ruleKey}
              size="xs"
              variant="outline"
              onClick={() => props.onJumpRule(ruleKey)}
            >
              {ruleKey}
            </Button>
          ))}
        </div>
      ) : null}

      {suggestedFollowUp ? (
        <div className="flex flex-col gap-1.5 rounded-md border border-warning/40 bg-warning/5 p-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-warning-foreground">
              {gt`Suggested follow-up Goal (post-merge answer)`}
            </span>
            <CopyButton text={suggestedFollowUp.statement} label={gt`Copy Goal`} />
          </div>
          <p className="text-foreground">{suggestedFollowUp.statement}</p>
          <p className="text-muted-foreground">{suggestedFollowUp.rationale}</p>
        </div>
      ) : null}

      {answering ? (
        <div className="flex flex-col gap-2 rounded-md border border-border/70 bg-muted/20 p-2.5">
          <div className="flex flex-wrap gap-1.5">
            {question.choices.map((choice) => (
              <Button
                key={choice.id}
                size="xs"
                variant={selectedChoice === choice.id ? "default" : "outline"}
                onClick={() => setSelectedChoice(choice.id)}
              >
                {choice.label}
              </Button>
            ))}
          </div>
          <Textarea
            size="sm"
            rows={2}
            value={note}
            placeholder={gt`Optional note for this answer…`}
            onChange={(event) => setNote(event.target.value)}
          />
          <div className="flex items-center justify-end gap-2">
            <Button size="xs" disabled={submitting} onClick={() => void submit()}>
              {submitting ? <Spinner size="sm" /> : null}
              {gt`Save answer`}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * A project's wiki: its documents, decisions, vocabulary and domain questions, always as the wiki now
 * stands. Changes that are not part of it yet wait above; the ones that joined are its history.
 */
export function ContextAgentWikiSettings(props: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly settings: ContextAgentAppSettings;
}) {
  const gt = useGT();
  const { projects, project, chooseProject } = useContextAgentProject(
    props.settings,
    props.environmentId,
  );
  if (project === null) {
    return (
      <SettingsSection title={gt`Wiki`}>
        <p className="p-4 text-sm text-muted-foreground">
          {gt`The context-agent app has no projects yet. Open one there first.`}
        </p>
      </SettingsSection>
    );
  }
  return (
    <ProjectWiki
      key={project.id}
      target={{
        environmentId: props.environmentId,
        instanceId: props.instanceId,
        projectId: project.id,
      }}
      projectRow={
        <ContextAgentProjectRow projects={projects} project={project} onChoose={chooseProject} />
      }
    />
  );
}

function ProjectWiki(props: {
  readonly target: ContextAgentProjectTarget;
  readonly projectRow: ReactNode;
}) {
  const gt = useGT();
  const { environmentId, instanceId, projectId } = props.target;
  const [tab, setTab] = useState<WikiTab>("documents");
  const [wikiFilter, setWikiFilter] = useState("");
  const [onlyOpenQuestions, setOnlyOpenQuestions] = useState(true);
  const [roleFilter, setRoleFilter] = useState<string>("all");
  const [highlightedRule, setHighlightedRule] = useState<string | null>(null);
  const [highlightedQuestion, setHighlightedQuestion] = useState<string | null>(null);
  const [evidenceNodeId, setEvidenceNodeId] = useState<string | null>(null);
  // Kept here, so terms being edited outlive a look at another part of the wiki.
  const [openVocabularyTerms, setOpenVocabularyTerms] = useState<ReadonlyArray<OpenVocabularyTerm>>(
    [],
  );

  const wikiQuery = useEnvironmentQuery(
    contextAgentSettingsEnvironment.projectWiki({
      environmentId,
      input: { instanceId, projectId },
    }),
  );
  const knowledgeJobs = useKnowledgeJobs(props.target, wikiQuery.refresh);

  const jumpToDomainRule = (ruleKey: string) => {
    setTab("documents");
    setWikiFilter("");
    setHighlightedRule(ruleKey);
  };

  const jumpToQuestion = (questionId: string) => {
    setTab("questions");
    setWikiFilter("");
    setOnlyOpenQuestions(false);
    setRoleFilter("all");
    setHighlightedQuestion(questionId);
  };

  const jumpToDomainSlug = (slug: string) => {
    setTab("documents");
    setWikiFilter(slug);
  };

  const wikiData =
    wikiQuery.data !== null && isAvailableWiki(wikiQuery.data) ? wikiQuery.data.wiki : null;
  const wikiUnsupported = wikiQuery.data !== null && isUnsupportedWiki(wikiQuery.data);

  const challengedByNode = new Map<string, ContextAgentChallengedProvenance>();
  for (const entry of wikiData?.challengedProvenance ?? []) {
    challengedByNode.set(entry.nodeId, entry);
  }

  const supersedesMap = new Map<string, Array<string>>();
  for (const adr of wikiData?.adrs ?? []) {
    if (adr.status === "superseded" && adr.supersededBy) {
      const existing = supersedesMap.get(adr.supersededBy) ?? [];
      existing.push(adr.adrId);
      supersedesMap.set(adr.supersededBy, existing);
    }
  }

  const needle = wikiFilter.trim().toLowerCase();
  const matchesFilter = (...fields: ReadonlyArray<string>) =>
    needle.length === 0 || fields.some((field) => field.toLowerCase().includes(needle));

  const roles = Array.from(
    new Set((wikiData?.questions ?? []).map((entry) => entry.question.recipientRole)),
  );
  const openQuestionsCount = (wikiData?.questions ?? []).filter(questionNeedsAttention).length;
  const filteredQuestions = (wikiData?.questions ?? []).filter((entry) => {
    if (onlyOpenQuestions && !questionNeedsAttention(entry)) return false;
    if (roleFilter !== "all" && entry.question.recipientRole !== roleFilter) return false;
    return matchesFilter(
      entry.question.question,
      entry.question.context,
      entry.question.recipientRole,
      entry.sessionTitle ?? "",
      ...entry.question.affectedRuleIds,
    );
  });

  const filteredDomainPages = (wikiData?.domainPages ?? []).filter((page) =>
    matchesFilter(
      page.slug,
      page.title,
      page.summary,
      ...page.rules.flatMap((rule) => [rule.ruleId, rule.body, rule.provenance.quote]),
    ),
  );

  const filteredKnowledge = (wikiData?.knowledgeArticles ?? []).filter((article) =>
    matchesFilter(
      article.slug,
      article.title,
      article.summary,
      article.body,
      ...article.relatedDomainSlugs,
    ),
  );

  const filteredAdrs = (wikiData?.adrs ?? []).filter((adr) =>
    matchesFilter(
      adr.adrId,
      adr.title,
      adr.problem,
      adr.decision,
      ...adr.invariants,
      ...adr.relatedDomainSlugs,
      ...adr.modulePaths,
    ),
  );

  const vocabulary = wikiData === null ? [] : vocabularyEntries(wikiData);
  const filteredVocabulary = vocabulary.filter((entry) =>
    matchesFilter(entry.term, entry.codeTerm ?? "", entry.meaning, ...entry.forbiddenSynonyms),
  );

  const openQuestionsAffecting = (ruleKey: string) =>
    (wikiData?.questions ?? []).filter(
      (entry) => questionNeedsAttention(entry) && entry.question.affectedRuleIds.includes(ruleKey),
    );

  const fullMarkdown = wikiData === null ? "" : wikiMarkdown(wikiData);
  const pendingChanges =
    wikiData === null
      ? []
      : pendingWikiChanges(wikiData, knowledgeJobs.jobs?.pendingWikiProposals ?? []);
  const tabs: ReadonlyArray<{ readonly tab: WikiTab; readonly label: string }> =
    wikiData === null
      ? []
      : [
          {
            tab: "documents",
            label: gt`Documents ${{ count: wikiData.domainPages.length + wikiData.knowledgeArticles.length }}`,
          },
          { tab: "decisions", label: gt`Decisions ${{ count: wikiData.adrs.length }}` },
          { tab: "vocabulary", label: gt`Vocabulary ${{ count: vocabulary.length }}` },
          { tab: "questions", label: gt`Questions ${{ count: openQuestionsCount }}` },
        ];

  return (
    <>
      <SettingsSection title={gt`Wiki`}>
        {props.projectRow}
        <WikiCompileRow knowledgeJobs={knowledgeJobs} />
      </SettingsSection>

      <SettingsSection title={gt`Contents`}>
        <div className="flex flex-col gap-4 p-3 sm:p-4">
          {wikiUnsupported ? (
            <p className="text-sm text-muted-foreground">
              {gt`Update and restart the context-agent app to see the project's wiki.`}
            </p>
          ) : wikiData === null ? (
            wikiQuery.error !== null ? (
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm text-destructive">{wikiQuery.error}</p>
                <Button size="xs" variant="outline" onClick={wikiQuery.refresh}>
                  {gt`Try again`}
                </Button>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Spinner size="sm" />
                {gt`Loading the wiki…`}
              </div>
            )
          ) : (
            <>
              {wikiQuery.error === null ? null : (
                <p role="alert" className="text-sm text-destructive">
                  {gt`Could not read the wiki again, so this is how it was before.`}{" "}
                  {wikiQuery.error}
                </p>
              )}
              <PendingWikiChanges
                target={props.target}
                changes={pendingChanges}
                knowledgeJobs={knowledgeJobs}
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <ToggleGroup
                  aria-label={gt`Part of the wiki`}
                  value={[tab]}
                  onValueChange={(values) => {
                    const chosen = tabs.find((entry) => entry.tab === values[0]);
                    if (chosen) setTab(chosen.tab);
                  }}
                >
                  {tabs.map((entry) => (
                    <Toggle key={entry.tab} value={entry.tab}>
                      {entry.label}
                    </Toggle>
                  ))}
                </ToggleGroup>
                <div className="flex items-center gap-1.5">
                  {fullMarkdown ? (
                    <CopyButton text={fullMarkdown} label={gt`Copy as Markdown`} />
                  ) : null}
                  <Button size="xs" variant="ghost" onClick={wikiQuery.refresh}>
                    <RefreshCwIcon aria-hidden />
                    {gt`Refresh`}
                  </Button>
                </div>
              </div>

              <Input
                size="sm"
                value={wikiFilter}
                placeholder={gt`Filter this list…`}
                aria-label={gt`Filter the wiki`}
                onChange={(event) => setWikiFilter(event.target.value)}
              />

              {tab === "questions" ? (
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-medium text-foreground">
                      {gt`Domain questions`} ({filteredQuestions.length})
                    </h3>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        size="xs"
                        variant={onlyOpenQuestions ? "default" : "outline"}
                        onClick={() => setOnlyOpenQuestions((current) => !current)}
                      >
                        {onlyOpenQuestions ? gt`Needs attention only` : gt`All questions`}
                      </Button>
                      {wikiData.openAllCopyText ? (
                        <CopyButton text={wikiData.openAllCopyText} label={gt`Copy all open`} />
                      ) : null}
                    </div>
                  </div>

                  {roles.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        size="xs"
                        variant={roleFilter === "all" ? "secondary" : "outline"}
                        onClick={() => setRoleFilter("all")}
                      >
                        {gt`All roles`}
                      </Button>
                      {roles.map((role) => (
                        <Button
                          key={role}
                          size="xs"
                          variant={roleFilter === role ? "secondary" : "outline"}
                          onClick={() => setRoleFilter(role)}
                        >
                          {role}
                        </Button>
                      ))}
                      {wikiData.openBundles.map((bundle) => (
                        <CopyButton
                          key={bundle.recipientRole}
                          text={bundle.copyText}
                          label={`${gt`Copy for`} ${bundle.recipientRole}`}
                        />
                      ))}
                    </div>
                  ) : null}

                  {filteredQuestions.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-border/70 p-3 text-xs text-muted-foreground">
                      {gt`No domain questions match the current filter.`}
                    </p>
                  ) : (
                    filteredQuestions.map((entry) => (
                      <ProjectQuestionCard
                        key={`${entry.goalInstanceId}-${entry.question.questionId}`}
                        entry={entry}
                        highlighted={highlightedQuestion === entry.question.questionId}
                        environmentId={environmentId}
                        instanceId={instanceId}
                        onJumpRule={jumpToDomainRule}
                        onAnswered={wikiQuery.refresh}
                      />
                    ))
                  )}

                  {wikiData.assumptions.length > 0 ? (
                    <div className="flex flex-col gap-1.5 rounded-lg border border-border/60 bg-muted/20 p-3">
                      <p className="text-xs font-medium text-foreground">
                        {gt`Recorded agent assumptions`} ({wikiData.assumptions.length})
                      </p>
                      {wikiData.assumptions.map((entry) => (
                        <div
                          key={`${entry.goalInstanceId}-${entry.assumption.assumptionId}`}
                          className="flex flex-col gap-0.5 text-xs"
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-medium text-foreground">
                              {entry.assumption.summary}
                            </span>
                            <Badge variant="outline" size="sm">
                              {entry.assumption.recordedBy}
                            </Badge>
                            {entry.sessionTitle ? (
                              <span className="text-muted-foreground">{entry.sessionTitle}</span>
                            ) : null}
                          </div>
                          <p className="text-muted-foreground">{entry.assumption.rationale}</p>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {tab === "documents" ? (
                <div className="flex flex-col gap-3">
                  <h3 className="text-sm font-medium text-foreground">
                    {gt`Rules`} ({filteredDomainPages.length})
                  </h3>
                  {filteredDomainPages.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-border/70 p-3 text-xs text-muted-foreground">
                      {gt`No rules yet. What the product must do is recorded here.`}
                    </p>
                  ) : (
                    filteredDomainPages.map((page) => (
                      <div
                        key={page.slug}
                        className="flex flex-col gap-2.5 rounded-lg border border-border/70 bg-background/60 p-3"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-foreground">
                            {page.title}
                          </span>
                          <span className="font-mono text-xs text-muted-foreground">
                            {page.slug}
                          </span>
                        </div>
                        {page.summary ? (
                          <p className="text-xs text-muted-foreground">{page.summary}</p>
                        ) : null}
                        <div className="flex flex-col gap-2">
                          {page.rules.map((rule) => {
                            const ruleKey = `${rule.slug}/${rule.ruleId}`;
                            const affecting = openQuestionsAffecting(ruleKey);
                            return (
                              <div
                                key={ruleKey}
                                className={
                                  highlightedRule === ruleKey
                                    ? "flex flex-col gap-1.5 rounded-md border border-ring bg-accent/25 p-2.5"
                                    : "flex flex-col gap-1.5 rounded-md border border-border/60 bg-muted/15 p-2.5"
                                }
                              >
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <Badge variant="secondary" size="sm">
                                    {rule.ruleId}
                                  </Badge>
                                  {rule.specAnchor ? (
                                    <Badge variant="outline" size="sm">
                                      {rule.specAnchor.specKind}: {rule.specAnchor.specRef}
                                    </Badge>
                                  ) : null}
                                </div>
                                <p className="text-sm text-foreground">{rule.body}</p>
                                <ProvenanceLine
                                  source={rule.provenance.source}
                                  quote={rule.provenance.quote}
                                  nodeId={rule.provenance.nodeId}
                                  challenged={
                                    rule.provenance.nodeId
                                      ? challengedByNode.get(rule.provenance.nodeId)
                                      : undefined
                                  }
                                  onInspectEvidence={setEvidenceNodeId}
                                />
                                {affecting.length > 0 ? (
                                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                    <span className="text-warning-foreground">
                                      {gt`Open questions affecting this rule`}:
                                    </span>
                                    {affecting.map((entry) => (
                                      <Button
                                        key={entry.question.questionId}
                                        size="xs"
                                        variant="outline"
                                        onClick={() => jumpToQuestion(entry.question.questionId)}
                                      >
                                        #{entry.question.number} {entry.question.recipientRole}
                                      </Button>
                                    ))}
                                  </div>
                                ) : null}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              ) : null}

              {tab === "documents" ? (
                <div className="flex flex-col gap-3">
                  <h3 className="text-sm font-medium text-foreground">
                    {gt`Background knowledge`} ({filteredKnowledge.length})
                  </h3>
                  {filteredKnowledge.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-border/70 p-3 text-xs text-muted-foreground">
                      {gt`No background knowledge yet. Facts that explain the product but are not rules are recorded here.`}
                    </p>
                  ) : (
                    filteredKnowledge.map((article) => (
                      <div
                        key={article.slug}
                        className="flex flex-col gap-2 rounded-lg border border-border/70 bg-background/60 p-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-foreground">
                              {article.title}
                            </span>
                            <span className="font-mono text-xs text-muted-foreground">
                              {article.slug}
                            </span>
                          </div>
                          <CopyButton
                            text={`# ${article.title}\n\n${article.summary}\n\n${article.body}`}
                            label={gt`Copy markdown`}
                          />
                        </div>
                        <p className="text-xs text-muted-foreground">{article.summary}</p>
                        {article.body ? (
                          <p className="text-sm whitespace-pre-wrap text-foreground">
                            {article.body}
                          </p>
                        ) : null}
                        {article.relatedDomainSlugs.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            <span className="text-muted-foreground">{gt`Related domains`}:</span>
                            {article.relatedDomainSlugs.map((slug) => (
                              <Button
                                key={slug}
                                size="xs"
                                variant="outline"
                                onClick={() => jumpToDomainSlug(slug)}
                              >
                                {slug}
                              </Button>
                            ))}
                          </div>
                        ) : null}
                        <ProvenanceLine
                          source={article.provenance.source}
                          quote={article.provenance.quote}
                          nodeId={article.provenance.nodeId}
                          challenged={
                            article.provenance.nodeId
                              ? challengedByNode.get(article.provenance.nodeId)
                              : undefined
                          }
                          onInspectEvidence={setEvidenceNodeId}
                        />
                      </div>
                    ))
                  )}
                </div>
              ) : null}

              {tab === "decisions" ? (
                <div className="flex flex-col gap-3">
                  <h3 className="text-sm font-medium text-foreground">
                    {gt`Decisions (ADRs)`} ({filteredAdrs.length})
                  </h3>
                  {filteredAdrs.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-border/70 p-3 text-xs text-muted-foreground">
                      {gt`No ADRs recorded for this project yet.`}
                    </p>
                  ) : (
                    filteredAdrs.map((adr) => {
                      const supersedes = supersedesMap.get(adr.adrId) ?? [];
                      return (
                        <div
                          key={adr.adrId}
                          className="flex flex-col gap-2 rounded-lg border border-border/70 bg-background/60 p-3"
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-xs font-medium text-muted-foreground">
                              {adr.adrId}
                            </span>
                            <span className="text-sm font-semibold text-foreground">
                              {adr.title}
                            </span>
                            <Badge
                              variant={adr.status === "accepted" ? "success" : "warning"}
                              size="sm"
                            >
                              {adr.status === "accepted"
                                ? gt`Accepted`
                                : adr.supersededBy
                                  ? `${gt`Superseded by`} ${adr.supersededBy}`
                                  : gt`Superseded`}
                            </Badge>
                            {supersedes.map((oldId) => (
                              <Badge key={oldId} variant="outline" size="sm">
                                {gt`Supersedes`} {oldId}
                              </Badge>
                            ))}
                          </div>
                          <p className="text-xs text-muted-foreground">
                            <strong className="text-foreground">{gt`Problem`}:</strong>{" "}
                            {adr.problem}
                          </p>
                          <p className="text-xs text-foreground">
                            <strong>{gt`Decision`}:</strong> {adr.decision}
                          </p>
                          {adr.rejectedAlternatives && adr.rejectedAlternatives.length > 0 ? (
                            <div className="flex flex-col gap-1 text-xs">
                              <span className="font-medium text-muted-foreground">
                                {gt`Rejected alternatives`}
                              </span>
                              <ul className="list-inside list-disc text-muted-foreground">
                                {adr.rejectedAlternatives.map((alt) => (
                                  <li key={alt.alternative}>
                                    <span className="text-foreground">{alt.alternative}</span>:{" "}
                                    {alt.reason}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ) : null}
                          {adr.invariants.length > 0 ? (
                            <div className="flex flex-col gap-1 text-xs">
                              <span className="font-medium text-muted-foreground">
                                {gt`Invariants`}
                              </span>
                              <ul className="list-inside list-disc text-foreground/90">
                                {adr.invariants.map((invariant) => (
                                  <li key={invariant}>{invariant}</li>
                                ))}
                              </ul>
                            </div>
                          ) : null}
                          {adr.relatedDomainSlugs.length > 0 ? (
                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                              <span className="text-muted-foreground">{gt`Related domains`}:</span>
                              {adr.relatedDomainSlugs.map((slug) => (
                                <Button
                                  key={slug}
                                  size="xs"
                                  variant="outline"
                                  onClick={() => jumpToDomainSlug(slug)}
                                >
                                  {slug}
                                </Button>
                              ))}
                            </div>
                          ) : null}
                          {adr.modulePaths.length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {adr.modulePaths.map((modulePath) => (
                                <Badge key={modulePath} variant="secondary" size="sm">
                                  {modulePath}
                                </Badge>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      );
                    })
                  )}
                </div>
              ) : null}

              {tab === "vocabulary" ? (
                <ContextAgentVocabulary
                  target={props.target}
                  vocabulary={vocabulary}
                  entries={filteredVocabulary}
                  editable={wikiData.vocabulary !== null}
                  openTerms={openVocabularyTerms}
                  setOpenTerms={setOpenVocabularyTerms}
                  onChanged={wikiQuery.refresh}
                />
              ) : null}
            </>
          )}
        </div>
      </SettingsSection>

      {wikiData === null ? null : <WikiHistorySection wiki={wikiData} />}

      <ContextAgentEvidenceSheet
        target={props.target}
        nodeId={evidenceNodeId}
        crossProject={false}
        onSelectNode={setEvidenceNodeId}
      />
    </>
  );
}
