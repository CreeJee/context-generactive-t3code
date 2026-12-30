import { adrStatusText } from "@t3tools/client-runtime/context-agent-board-content";
import {
  ASSUMPTION_RECORDER_LABELS,
  QUESTION_ORIGIN_LABELS,
  WIKI_PROVENANCE_LABELS,
} from "@t3tools/client-runtime/context-agent-board-presentation";
import {
  challengedProvenanceText,
  domainQuestionStatusLabel,
  initialWikiView,
  type OpenVocabularyEntry,
  pendingWikiChanges,
  showDomainPage,
  showDomainQuestion,
  showDomainRule,
  wikiContent,
  wikiMarkdown,
  type WikiView,
} from "@t3tools/client-runtime/context-agent-wiki";
import type {
  ContextAgentDomainQuestionSuggestedGoal,
  ContextAgentWikiProvenance,
} from "@t3tools/contracts/contextAgentBoard";
import {
  type ContextAgentEngineSettings,
  type ContextAgentChallengedProvenance,
  type ContextAgentProjectDomainQuestion,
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
import {
  PendingWikiChanges,
  WikiProposalJobRow,
  WikiHistorySection,
} from "./ContextAgentWikiChanges";
import { SettingsSection } from "./settingsLayout";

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
  readonly provenance: ContextAgentWikiProvenance;
  readonly challenged: ContextAgentChallengedProvenance | null;
  readonly onInspectEvidence: (memoryEntryId: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { source, quote, memoryEntryId } = props.provenance;
  return (
    <div className="flex flex-col gap-1 text-xs">
      <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
        <Badge variant="outline" size="sm">
          {m(WIKI_PROVENANCE_LABELS[source])}
        </Badge>
        {quote ? <span className="italic">“{quote}”</span> : null}
        {memoryEntryId ? (
          <Button
            size="xs"
            variant="outline"
            onClick={() => props.onInspectEvidence(memoryEntryId)}
          >
            <SearchIcon aria-hidden />
            {gt`Inspect evidence & trace`}
          </Button>
        ) : null}
      </div>
      {props.challenged ? (
        <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-warning/40 bg-warning/5 px-2 py-1 text-warning-foreground">
          <TriangleAlertIcon className="size-3.5 shrink-0" aria-hidden />
          <span>{challengedProvenanceText(props.challenged, m)}</span>
        </div>
      ) : null}
    </div>
  );
}

function ProjectDomainQuestionCard(props: {
  readonly entry: ContextAgentProjectDomainQuestion;
  readonly highlighted: boolean;
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly onJumpRule: (ruleKey: string) => void;
  readonly onAnswered: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, instanceId } = props;
  const sendAnswer = useAtomCommand(contextAgentSettingsEnvironment.answerProjectDomainQuestion, {
    reportFailure: false,
  });
  const { question } = props.entry;
  const [answering, setAnswering] = useState(false);
  const [selectedChoice, setSelectedChoice] = useState(
    question.answer?.choiceId ?? question.defaultChoiceId,
  );
  const [note, setNote] = useState(question.answer?.note ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [suggestedFollowUp, setSuggestedFollowUp] =
    useState<ContextAgentDomainQuestionSuggestedGoal | null>(
      question.answer?.suggestedGoal ?? null,
    );

  const resolution = question.answer?.resolution ?? null;
  const badgeVariant: "warning" | "error" | "success" | "secondary" =
    resolution === null
      ? "warning"
      : resolution === "reconciling"
        ? "warning"
        : resolution === "unapplied_post_merge"
          ? "error"
          : "success";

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
            {m(domainQuestionStatusLabel(question))}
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
  readonly settings: ContextAgentEngineSettings;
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
          {gt`The context-agent engine has no projects yet. Open one there first.`}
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
  const m = useMessages();
  const { environmentId, instanceId, projectId } = props.target;
  const [view, setView] = useState(initialWikiView);
  const changeView = (update: Partial<WikiView>) =>
    setView((current) => ({ ...current, ...update }));
  const [evidenceEntryId, setEvidenceEntryId] = useState<string | null>(null);
  // Kept here, so vocabulary entries being edited outlive a look at another part of the wiki.
  const [openVocabularyEntries, setOpenVocabularyEntries] = useState<
    ReadonlyArray<OpenVocabularyEntry>
  >([]);

  const wikiQuery = useEnvironmentQuery(
    contextAgentSettingsEnvironment.projectWiki({
      environmentId,
      input: { instanceId, projectId },
    }),
  );
  const knowledgeJobs = useKnowledgeJobs(props.target, wikiQuery.refresh);

  const wikiData =
    wikiQuery.data !== null && isAvailableWiki(wikiQuery.data) ? wikiQuery.data.wiki : null;
  const wikiUnsupported = wikiQuery.data !== null && isUnsupportedWiki(wikiQuery.data);

  const content = wikiData === null ? null : wikiContent(wikiData, view);
  const fullMarkdown = wikiData === null ? "" : wikiMarkdown(wikiData);
  const pendingChanges =
    wikiData === null
      ? []
      : pendingWikiChanges(wikiData, knowledgeJobs.jobs?.pendingWikiProposals ?? []);

  return (
    <>
      <SettingsSection title={gt`Wiki`}>
        {props.projectRow}
        <WikiProposalJobRow knowledgeJobs={knowledgeJobs} />
      </SettingsSection>

      <SettingsSection title={gt`Contents`}>
        <div className="flex flex-col gap-4 p-3 sm:p-4">
          {wikiUnsupported ? (
            <p className="text-sm text-muted-foreground">
              {gt`Update and restart the context-agent engine to see the project's wiki.`}
            </p>
          ) : wikiData === null || content === null ? (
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
                  value={[view.tab]}
                  onValueChange={(values) => {
                    const chosen = content.tabs.find(({ tab }) => tab === values[0]);
                    if (chosen) changeView({ tab: chosen.tab });
                  }}
                >
                  {content.tabs.map(({ tab, label }) => (
                    <Toggle key={tab} value={tab}>
                      {m(label)}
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
                value={view.filter}
                placeholder={gt`Filter this list…`}
                aria-label={gt`Filter the wiki`}
                onChange={(event) => changeView({ filter: event.target.value })}
              />

              {view.tab === "questions" ? (
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-medium text-foreground">
                      {gt`Domain questions`} ({content.questions.length})
                    </h3>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        size="xs"
                        variant={view.onlyOpenQuestions ? "default" : "outline"}
                        onClick={() => changeView({ onlyOpenQuestions: !view.onlyOpenQuestions })}
                      >
                        {view.onlyOpenQuestions ? gt`Needs attention only` : gt`All questions`}
                      </Button>
                      {wikiData.openAllCopyText ? (
                        <CopyButton text={wikiData.openAllCopyText} label={gt`Copy all open`} />
                      ) : null}
                    </div>
                  </div>

                  {content.recipientRoles.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        size="xs"
                        variant={view.recipientRole === null ? "secondary" : "outline"}
                        onClick={() => changeView({ recipientRole: null })}
                      >
                        {gt`All roles`}
                      </Button>
                      {content.recipientRoles.map((role) => (
                        <Button
                          key={role}
                          size="xs"
                          variant={view.recipientRole === role ? "secondary" : "outline"}
                          onClick={() => changeView({ recipientRole: role })}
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

                  {content.questions.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-border/70 p-3 text-xs text-muted-foreground">
                      {gt`No domain questions match the current filter.`}
                    </p>
                  ) : (
                    content.questions.map((entry) => (
                      <ProjectDomainQuestionCard
                        key={`${entry.goalInstanceId}-${entry.question.questionId}`}
                        entry={entry}
                        highlighted={view.highlightedQuestion === entry.question.questionId}
                        environmentId={environmentId}
                        instanceId={instanceId}
                        onJumpRule={(ruleKey) => setView(showDomainRule(view, ruleKey))}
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
                              {m(ASSUMPTION_RECORDER_LABELS[entry.assumption.recordedBy])}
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

              {view.tab === "documents" ? (
                <div className="flex flex-col gap-3">
                  <h3 className="text-sm font-medium text-foreground">
                    {gt`Rules`} ({content.domainPages.length})
                  </h3>
                  {content.domainPages.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-border/70 p-3 text-xs text-muted-foreground">
                      {gt`No rules yet. What the product must do is recorded here.`}
                    </p>
                  ) : (
                    content.domainPages.map((page) => (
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
                          {page.rules.map((rule) => (
                            <div
                              key={rule.key}
                              className={
                                view.highlightedRule === rule.key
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
                                provenance={rule.provenance}
                                challenged={rule.challenged}
                                onInspectEvidence={setEvidenceEntryId}
                              />
                              {rule.openQuestions.length > 0 ? (
                                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                  <span className="text-warning-foreground">
                                    {gt`Open questions affecting this rule`}:
                                  </span>
                                  {rule.openQuestions.map(({ question }) => (
                                    <Button
                                      key={question.questionId}
                                      size="xs"
                                      variant="outline"
                                      onClick={() =>
                                        setView(showDomainQuestion(view, question.questionId))
                                      }
                                    >
                                      #{question.number} {question.recipientRole}
                                    </Button>
                                  ))}
                                </div>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              ) : null}

              {view.tab === "documents" ? (
                <div className="flex flex-col gap-3">
                  <h3 className="text-sm font-medium text-foreground">
                    {gt`Background knowledge`} ({content.knowledgeArticles.length})
                  </h3>
                  {content.knowledgeArticles.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-border/70 p-3 text-xs text-muted-foreground">
                      {gt`No background knowledge yet. Facts that explain the product but are not rules are recorded here.`}
                    </p>
                  ) : (
                    content.knowledgeArticles.map((article) => (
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
                          <CopyButton text={article.markdown} label={gt`Copy markdown`} />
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
                                onClick={() => setView(showDomainPage(view, slug))}
                              >
                                {slug}
                              </Button>
                            ))}
                          </div>
                        ) : null}
                        <ProvenanceLine
                          provenance={article.provenance}
                          challenged={article.challenged}
                          onInspectEvidence={setEvidenceEntryId}
                        />
                      </div>
                    ))
                  )}
                </div>
              ) : null}

              {view.tab === "decisions" ? (
                <div className="flex flex-col gap-3">
                  <h3 className="text-sm font-medium text-foreground">
                    {gt`Decisions (ADRs)`} ({content.adrs.length})
                  </h3>
                  {content.adrs.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-border/70 p-3 text-xs text-muted-foreground">
                      {gt`No ADRs recorded for this project yet.`}
                    </p>
                  ) : (
                    content.adrs.map((adr) => (
                      <div
                        key={adr.adrId}
                        className="flex flex-col gap-2 rounded-lg border border-border/70 bg-background/60 p-3"
                      >
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-xs font-medium text-muted-foreground">
                            {adr.adrId}
                          </span>
                          <span className="text-sm font-semibold text-foreground">{adr.title}</span>
                          <Badge
                            variant={adr.status === "accepted" ? "success" : "warning"}
                            size="sm"
                          >
                            {adrStatusText(adr, m)}
                          </Badge>
                          {adr.supersedes.map((oldId) => (
                            <Badge key={oldId} variant="outline" size="sm">
                              {gt`Supersedes`} {oldId}
                            </Badge>
                          ))}
                        </div>
                        <p className="text-xs text-muted-foreground">
                          <strong className="text-foreground">{gt`Problem`}:</strong> {adr.problem}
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
                                onClick={() => setView(showDomainPage(view, slug))}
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
                    ))
                  )}
                </div>
              ) : null}

              {view.tab === "vocabulary" ? (
                <ContextAgentVocabulary
                  target={props.target}
                  vocabulary={content.vocabulary}
                  entries={content.shownVocabulary}
                  openEntries={openVocabularyEntries}
                  setOpenEntries={setOpenVocabularyEntries}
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
        memoryEntryId={evidenceEntryId}
        crossProject={false}
        onSelectEntry={setEvidenceEntryId}
      />
    </>
  );
}
