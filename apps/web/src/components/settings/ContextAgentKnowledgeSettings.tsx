import {
  QUESTION_ORIGIN_LABELS,
  QUESTION_RESOLUTION_LABELS,
  WIKI_OVERLAY_STATUS_LABELS,
  WIKI_PROVENANCE_LABELS,
} from "@t3tools/client-runtime/context-agent-board-presentation";
import {
  type ContextAgentAppSettings,
  type ContextAgentChallengedProvenance,
  type ContextAgentProjectQuestion,
  type ContextAgentProjectWikiData,
  ContextAgentProjectWikiResult,
  type ContextAgentWikiAdr,
  ContextAgentWikiConflict,
  type EnvironmentId,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react";
import {
  BookOpenIcon,
  CheckIcon,
  CopyIcon,
  RefreshCwIcon,
  SearchIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useState } from "react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { contextAgentSettingsEnvironment } from "../../state/contextAgentSettings";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Spinner } from "../ui/spinner";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { ContextAgentMemoryBrowser } from "./ContextAgentMemoryBrowser";
import { toastCommandFailure } from "./contextAgentSettingsControls";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useOptionalSettingsScope } from "./SettingsScopeContext";

type Translate = ReturnType<typeof useGT>;
type ViewMode = "wiki" | "memory";
type WikiSectionFilter = "all" | "questions" | "domain" | "knowledge" | "adr" | "glossary";

const isAvailableWiki = ContextAgentProjectWikiResult.guards.Available;
const isUnsupportedWiki = ContextAgentProjectWikiResult.guards.Unsupported;
const conflictKey = (conflict: ContextAgentWikiConflict): string =>
  ContextAgentWikiConflict.match(conflict, {
    OverlayOverlap: (c) => `${c.kind}:${c.key}:overlap:${c.otherGoalInstanceId}`,
    BaseChanged: (c) => `${c.kind}:${c.key}:base:${c.changedRevision}`,
  });

interface ProjectChoice {
  readonly id: string;
  readonly name: string;
  readonly root: string;
}

function collectProjects(settings: ContextAgentAppSettings): ReadonlyArray<ProjectChoice> {
  const seen = new Set<string>();
  const choices: Array<ProjectChoice> = [];
  for (const project of settings.goals.projectOrder) {
    if (seen.has(project.id)) continue;
    seen.add(project.id);
    choices.push({ id: project.id, name: project.name, root: project.root });
  }
  for (const project of settings.recall.projects) {
    if (seen.has(project.id)) continue;
    seen.add(project.id);
    choices.push({ id: project.id, name: project.name, root: project.root });
  }
  return choices;
}

function assembleWikiMarkdown(wiki: ContextAgentProjectWikiData): string {
  const entries = Object.entries(wiki.markdownFiles).toSorted(([a], [b]) => a.localeCompare(b));
  return entries.map(([path, body]) => `<!-- ${path} -->\n${body.trimEnd()}`).join("\n\n---\n\n");
}

function isQuestionOpenOrNeedsAction(entry: ContextAgentProjectQuestion): boolean {
  const answer = entry.question.answer;
  if (answer === null) return true;
  return answer.resolution === "reconciling" || answer.resolution === "unapplied_post_merge";
}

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
      environmentId: props.environmentId,
      input: {
        instanceId: props.instanceId,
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
          {gt`Stakeholder note`}: {question.answer.note}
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
            placeholder={gt`Optional note from the stakeholder…`}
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

function sectionTabLabel(section: WikiSectionFilter, gt: Translate): string {
  const labels: Record<WikiSectionFilter, string> = {
    all: gt`All`,
    questions: gt`PM & Open Problems`,
    domain: gt`Domain Rules`,
    knowledge: gt`Background Knowledge`,
    adr: gt`ADRs`,
    glossary: gt`Glossary`,
  };
  return labels[section];
}

/**
 * Project-level LLM Wiki & Knowledge Base settings page (`split-wiki` normative/non-normative
 * separation, computed ADR supersession & challenged-provenance signals, PM stakeholder questions,
 * and memory graph search with evidence & correction trace).
 */
export function ContextAgentKnowledgeSettings(props: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly settings: ContextAgentAppSettings;
}) {
  const gt = useGT();
  const m = useMessages();
  const scopeContext = useOptionalSettingsScope();
  const resolvedScope = scopeContext?.scope;
  const projects = collectProjects(props.settings);

  const scopeRoot =
    resolvedScope?.kind === "project" || resolvedScope?.kind === "checkout"
      ? (resolvedScope.members.find((member) => member.environmentId === props.environmentId)
          ?.workspaceRoot ?? null)
      : null;

  const [chosenProjectId, setChosenProjectId] = useState<string | null>(null);
  const project =
    projects.find((candidate) => candidate.id === chosenProjectId) ??
    (scopeRoot !== null ? projects.find((candidate) => candidate.root === scopeRoot) : undefined) ??
    projects[0] ??
    null;

  const [mode, setMode] = useState<ViewMode>("wiki");
  const [selectedGoalOverlay, setSelectedGoalOverlay] = useState<string>("base");
  const [section, setSection] = useState<WikiSectionFilter>("all");
  const [wikiFilter, setWikiFilter] = useState("");
  const [onlyOpenQuestions, setOnlyOpenQuestions] = useState(true);
  const [roleFilter, setRoleFilter] = useState<string>("all");
  const [highlightedRule, setHighlightedRule] = useState<string | null>(null);
  const [highlightedQuestion, setHighlightedQuestion] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [cameFromWiki, setCameFromWiki] = useState(false);

  const wikiQuery = useEnvironmentQuery(
    project === null
      ? null
      : contextAgentSettingsEnvironment.projectWiki({
          environmentId: props.environmentId,
          input: {
            instanceId: props.instanceId,
            projectId: project.id,
            ...(selectedGoalOverlay !== "base" ? { goalInstanceId: selectedGoalOverlay } : {}),
          },
        }),
  );

  const openEvidenceFromWiki = (nodeId: string) => {
    setSelectedNodeId(nodeId);
    setCameFromWiki(true);
    setMode("memory");
  };

  const jumpToDomainRule = (ruleKey: string) => {
    setMode("wiki");
    setSection("domain");
    setHighlightedRule(ruleKey);
  };

  const jumpToQuestion = (questionId: string) => {
    setMode("wiki");
    setSection("questions");
    setOnlyOpenQuestions(false);
    setRoleFilter("all");
    setHighlightedQuestion(questionId);
  };

  const jumpToDomainSlug = (slug: string) => {
    setMode("wiki");
    setSection("domain");
    setWikiFilter(slug);
  };

  if (project === null) {
    return (
      <SettingsSection title={gt`Wiki & knowledge`}>
        <p className="text-sm text-muted-foreground">
          {gt`No projects are registered in the context-agent app yet. Open a project first to inspect its LLM wiki and knowledge base.`}
        </p>
      </SettingsSection>
    );
  }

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
  const openQuestionsCount = (wikiData?.questions ?? []).filter(isQuestionOpenOrNeedsAction).length;
  const filteredQuestions = (wikiData?.questions ?? []).filter((entry) => {
    if (onlyOpenQuestions && !isQuestionOpenOrNeedsAction(entry)) return false;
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

  const filteredAdrs: ReadonlyArray<ContextAgentWikiAdr> = (wikiData?.adrs ?? []).filter((adr) =>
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

  const filteredGlossary = (wikiData?.glossaryTerms ?? []).filter((entry) =>
    matchesFilter(entry.domainTerm, entry.codeTerm, entry.meaning, ...entry.forbiddenSynonyms),
  );

  const showSection = (target: Exclude<WikiSectionFilter, "all">) =>
    section === "all" || section === target;

  const openQuestionsAffecting = (ruleKey: string) =>
    (wikiData?.questions ?? []).filter(
      (entry) =>
        isQuestionOpenOrNeedsAction(entry) && entry.question.affectedRuleIds.includes(ruleKey),
    );

  const fullMarkdown = wikiData === null ? "" : assembleWikiMarkdown(wikiData);
  const totalRuleCount = (wikiData?.domainPages ?? []).reduce(
    (sum, page) => sum + page.rules.length,
    0,
  );
  const supersededAdrCount = (wikiData?.adrs ?? []).filter(
    (adr) => adr.status === "superseded",
  ).length;

  return (
    <>
      <SettingsSection title={gt`Wiki & knowledge`}>
        <SettingsRow
          title={gt`Project`}
          description={project.root}
          control={
            <Select
              value={project.id}
              onValueChange={(value) => {
                if (value !== null) {
                  setChosenProjectId(value);
                  setSelectedGoalOverlay("base");
                  setSelectedNodeId(null);
                  setCameFromWiki(false);
                }
              }}
            >
              <SelectTrigger aria-label={gt`Project`} size="sm">
                <SelectValue>{project.name}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {projects.map((candidate) => (
                  <SelectItem key={candidate.id} value={candidate.id}>
                    {candidate.name}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
        />
        <SettingsRow
          title={gt`View`}
          description={gt`Switch between structured LLM wiki records (rules, background knowledge, ADRs, PM questions, glossary) and the stored memory graph.`}
          control={
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                size="sm"
                variant={mode === "wiki" ? "default" : "outline"}
                onClick={() => {
                  setMode("wiki");
                  setCameFromWiki(false);
                }}
              >
                <BookOpenIcon aria-hidden />
                {gt`LLM wiki`}
              </Button>
              <Button
                size="sm"
                variant={mode === "memory" ? "default" : "outline"}
                onClick={() => setMode("memory")}
              >
                <SearchIcon aria-hidden />
                {gt`Knowledge base`}
              </Button>
            </div>
          }
        />
      </SettingsSection>

      {mode === "memory" ? (
        <ContextAgentMemoryBrowser
          environmentId={props.environmentId}
          instanceId={props.instanceId}
          projectId={project.id}
          selectedNodeId={selectedNodeId}
          onSelectNode={(nodeId) => setSelectedNodeId(nodeId)}
          onOpenWiki={() => {
            wikiQuery.refresh();
            setMode("wiki");
            setCameFromWiki(false);
          }}
          backToWiki={
            cameFromWiki
              ? () => {
                  setMode("wiki");
                  setCameFromWiki(false);
                }
              : undefined
          }
        />
      ) : (
        <SettingsSection title={gt`LLM wiki`}>
          <div className="flex flex-col gap-4">
            {wikiUnsupported ? (
              <p className="rounded-lg border border-border/70 p-3 text-sm text-muted-foreground">
                {gt`Update and restart the context-agent app to inspect project-level LLM wiki records, stakeholder questions, and background knowledge.`}
              </p>
            ) : wikiQuery.error !== null ? (
              <p className="text-sm text-destructive">{wikiQuery.error}</p>
            ) : wikiData === null ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Spinner size="sm" />
                {gt`Loading LLM wiki…`}
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Badge variant="secondary" size="sm">
                    {gt`Base`} r{wikiData.baseRevision}
                  </Badge>
                  {wikiData.overlayStatus ? (
                    <Badge variant="info" size="sm">
                      {m(WIKI_OVERLAY_STATUS_LABELS[wikiData.overlayStatus])}
                    </Badge>
                  ) : null}
                  <Badge variant={openQuestionsCount > 0 ? "warning" : "outline"} size="sm">
                    {gt`Open PM questions`}: {openQuestionsCount}
                  </Badge>
                  <Badge variant="outline" size="sm">
                    {gt`Domain rules`}: {totalRuleCount}
                  </Badge>
                  <Badge variant="outline" size="sm">
                    {gt`Knowledge`}: {wikiData.knowledgeArticles.length}
                  </Badge>
                  <Badge variant="outline" size="sm">
                    {gt`ADRs`}: {wikiData.adrs.length - supersededAdrCount} / {wikiData.adrs.length}
                  </Badge>
                  <Badge variant="outline" size="sm">
                    {gt`Glossary`}: {wikiData.glossaryTerms.length}
                  </Badge>
                  {wikiData.challengedProvenance.length > 0 ? (
                    <Badge variant="warning" size="sm">
                      {gt`Challenged provenance`}: {wikiData.challengedProvenance.length}
                    </Badge>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Select
                    value={selectedGoalOverlay}
                    onValueChange={(value) => {
                      if (value !== null) setSelectedGoalOverlay(value);
                    }}
                  >
                    <SelectTrigger aria-label={gt`Wiki revision lens`} size="sm">
                      <SelectValue>
                        {selectedGoalOverlay === "base"
                          ? gt`Base wiki`
                          : (() => {
                              const found = wikiData.overlays.find(
                                (entry) => entry.goalInstanceId === selectedGoalOverlay,
                              );
                              if (found?.sessionTitle) return found.sessionTitle;
                              if (selectedGoalOverlay.startsWith("wiki-distill:")) {
                                return gt`Memory distillation`;
                              }
                              return selectedGoalOverlay;
                            })()}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      <SelectItem value="base">{gt`Base wiki`}</SelectItem>
                      {wikiData.overlays.map((overlay) => (
                        <SelectItem key={overlay.goalInstanceId} value={overlay.goalInstanceId}>
                          {overlay.sessionTitle ??
                            (overlay.goalInstanceId.startsWith("wiki-distill:")
                              ? gt`Memory distillation`
                              : overlay.goalInstanceId)}{" "}
                          · {m(WIKI_OVERLAY_STATUS_LABELS[overlay.status])}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                  <div className="min-w-48 flex-1">
                    <Input
                      size="sm"
                      value={wikiFilter}
                      placeholder={gt`Filter rules, knowledge, ADRs, questions, or terms…`}
                      aria-label={gt`Filter LLM wiki`}
                      onChange={(event) => setWikiFilter(event.target.value)}
                    />
                  </div>
                  {fullMarkdown ? (
                    <CopyButton text={fullMarkdown} label={gt`Copy wiki markdown`} />
                  ) : null}
                  <Button size="sm" variant="ghost" onClick={wikiQuery.refresh}>
                    <RefreshCwIcon aria-hidden />
                    {gt`Refresh`}
                  </Button>
                </div>

                {wikiData.conflicts.length > 0 ? (
                  <div className="flex flex-col gap-1 rounded-md border border-warning/40 bg-warning/5 p-3 text-xs text-warning-foreground">
                    <p className="font-medium">
                      {gt`Overlay conflicts detected`} ({wikiData.conflicts.length})
                    </p>
                    {wikiData.conflicts.map((conflict) => (
                      <span key={conflictKey(conflict)}>
                        {conflict.kind}: {conflict.key}
                      </span>
                    ))}
                  </div>
                ) : null}

                <div className="flex flex-wrap gap-1.5">
                  {(["all", "questions", "domain", "knowledge", "adr", "glossary"] as const).map(
                    (tab) => (
                      <Button
                        key={tab}
                        size="xs"
                        variant={section === tab ? "default" : "outline"}
                        onClick={() => setSection(tab)}
                      >
                        {sectionTabLabel(tab, gt)}
                      </Button>
                    ),
                  )}
                </div>

                {wikiData.domainPages.length === 0 &&
                wikiData.knowledgeArticles.length === 0 &&
                wikiData.adrs.length === 0 &&
                wikiData.glossaryTerms.length === 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-border/70 bg-muted/20 p-3 text-xs">
                    <span className="text-muted-foreground">
                      {gt`No LLM Wiki entries yet. You can compile non-superseded project memory clusters into the Wiki from the Knowledge base tab.`}
                    </span>
                    <Button size="xs" variant="outline" onClick={() => setMode("memory")}>
                      {gt`Open batch compiler`}
                    </Button>
                  </div>
                ) : null}

                {showSection("questions") ? (
                  <div className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-medium text-foreground">
                        {gt`PM & stakeholder questions`} ({filteredQuestions.length})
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
                        {gt`No stakeholder questions match the current filter.`}
                      </p>
                    ) : (
                      filteredQuestions.map((entry) => (
                        <ProjectQuestionCard
                          key={`${entry.goalInstanceId}-${entry.question.questionId}`}
                          entry={entry}
                          highlighted={highlightedQuestion === entry.question.questionId}
                          environmentId={props.environmentId}
                          instanceId={props.instanceId}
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

                {showSection("domain") ? (
                  <div className="flex flex-col gap-3">
                    <h3 className="text-sm font-medium text-foreground">
                      {gt`Domain rules (normative)`} ({filteredDomainPages.length})
                    </h3>
                    {filteredDomainPages.length === 0 ? (
                      <p className="rounded-lg border border-dashed border-border/70 p-3 text-xs text-muted-foreground">
                        {gt`No domain pages recorded yet. Normative product rules free of code paths live here.`}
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
                            {page.fromOverlay ? (
                              <Badge variant="info" size="sm">
                                {gt`Changed in overlay`}
                              </Badge>
                            ) : null}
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
                                    onInspectEvidence={openEvidenceFromWiki}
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

                {showSection("knowledge") ? (
                  <div className="flex flex-col gap-3">
                    <h3 className="text-sm font-medium text-foreground">
                      {gt`Background knowledge (non-normative)`} ({filteredKnowledge.length})
                    </h3>
                    {filteredKnowledge.length === 0 ? (
                      <p className="rounded-lg border border-dashed border-border/70 p-3 text-xs text-muted-foreground">
                        {gt`No background knowledge articles yet. Following split-wiki's boundary, reusable non-normative facts live here while prescriptive rules live in Domain Rules and technical choices in ADRs.`}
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
                              {article.fromOverlay ? (
                                <Badge variant="info" size="sm">
                                  {gt`Changed in overlay`}
                                </Badge>
                              ) : null}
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
                            onInspectEvidence={openEvidenceFromWiki}
                          />
                        </div>
                      ))
                    )}
                  </div>
                ) : null}

                {showSection("adr") ? (
                  <div className="flex flex-col gap-3">
                    <h3 className="text-sm font-medium text-foreground">
                      {gt`Architecture decisions (ADRs)`} ({filteredAdrs.length})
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
                              {adr.fromOverlay ? (
                                <Badge variant="info" size="sm">
                                  {gt`Changed in overlay`}
                                </Badge>
                              ) : null}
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
                                <span className="text-muted-foreground">
                                  {gt`Related domains`}:
                                </span>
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

                {showSection("glossary") ? (
                  <div className="flex flex-col gap-3">
                    <h3 className="text-sm font-medium text-foreground">
                      {gt`Domain glossary`} ({filteredGlossary.length})
                    </h3>
                    {filteredGlossary.length === 0 ? (
                      <p className="rounded-lg border border-dashed border-border/70 p-3 text-xs text-muted-foreground">
                        {gt`No glossary terms recorded yet.`}
                      </p>
                    ) : (
                      <div className="flex flex-col gap-2">
                        {filteredGlossary.map((entry) => (
                          <div
                            key={`${entry.domainTerm}-${entry.codeTerm}`}
                            className="flex flex-col gap-1.5 rounded-lg border border-border/70 bg-background/60 p-3"
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold text-foreground">
                                {entry.domainTerm}
                              </span>
                              <span className="text-xs text-muted-foreground">↔</span>
                              <Badge variant="outline" size="sm">
                                {entry.codeTerm}
                              </Badge>
                              {entry.fromOverlay ? (
                                <Badge variant="info" size="sm">
                                  {gt`Changed in overlay`}
                                </Badge>
                              ) : null}
                            </div>
                            <p className="text-xs text-foreground/90">{entry.meaning}</p>
                            {entry.forbiddenSynonyms.length > 0 ? (
                              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                <span className="text-muted-foreground">
                                  {gt`Forbidden synonyms`}:
                                </span>
                                {entry.forbiddenSynonyms.map((word) => (
                                  <Badge key={word} variant="error" size="sm">
                                    {word}
                                  </Badge>
                                ))}
                              </div>
                            ) : null}
                            {entry.provenance ? (
                              <ProvenanceLine
                                source={entry.provenance.source}
                                quote={entry.provenance.quote}
                                nodeId={entry.provenance.nodeId}
                                challenged={
                                  entry.provenance.nodeId
                                    ? challengedByNode.get(entry.provenance.nodeId)
                                    : undefined
                                }
                                onInspectEvidence={openEvidenceFromWiki}
                              />
                            ) : null}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : null}
              </>
            )}
          </div>
        </SettingsSection>
      )}
    </>
  );
}
