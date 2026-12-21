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
import type { MenuAction } from "@react-native-menu/menu";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { Chip } from "../../../components/ui/Chip";
import { Menu } from "../../../components/ui/Menu";
import { Notice } from "../../../components/ui/Notice";
import { SegmentedControl } from "../../../components/ui/SegmentedControl";
import { cn } from "../../../lib/cn";
import { copyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { contextAgentSettingsEnvironment } from "../../../state/contextAgentSettings";
import { useEnvironmentQuery } from "../../../state/query";
import { useAtomCommand } from "../../../state/use-atom-command";
import { SettingsSection } from "../components/SettingsSection";
import { useSettingsEnvironmentFilter } from "../settings-environment-filter";
import { commandFailureMessage } from "./contextAgentModelChoices";
import { ContextAgentMobileMemoryBrowser } from "./ContextAgentMobileMemoryBrowser";
import { ContextAgentMobileSettingsShell } from "./ContextAgentMobileSettingsShell";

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
  const entries = Object.entries(wiki.markdownFiles).sort(([a], [b]) => a.localeCompare(b));
  return entries.map(([path, body]) => `<!-- ${path} -->\n${body.trimEnd()}`).join("\n\n---\n\n");
}

function isQuestionOpenOrNeedsAction(entry: ContextAgentProjectQuestion): boolean {
  const answer = entry.question.answer;
  if (answer === null) return true;
  return answer.resolution === "reconciling" || answer.resolution === "unapplied_post_merge";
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

export function SettingsContextAgentKnowledgeRouteScreen() {
  const gt = useGT();
  return (
    <ContextAgentMobileSettingsShell title={gt`Wiki & knowledge`}>
      {({ target, settings, onNotify, onError }) => (
        <KnowledgeContent
          environmentId={target.environmentId}
          instanceId={target.input.instanceId}
          settings={settings}
          onNotify={onNotify}
          onError={onError}
        />
      )}
    </ContextAgentMobileSettingsShell>
  );
}

function KnowledgeContent({
  environmentId,
  instanceId,
  settings,
  onNotify,
  onError,
}: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly settings: ContextAgentAppSettings;
  readonly onNotify: (message: string) => void;
  readonly onError: (message: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { projectGroups, selectedProjectKey } = useSettingsEnvironmentFilter();
  const selectedGroup = projectGroups.find((group) => group.key === selectedProjectKey);
  const scopeRoot =
    selectedGroup?.members.find((member) => member.project.environmentId === environmentId)?.project
      .workspaceRoot ?? null;
  const projects = collectProjects(settings);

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
          environmentId,
          input: {
            instanceId,
            projectId: project.id,
            ...(selectedGoalOverlay !== "base" ? { goalInstanceId: selectedGoalOverlay } : {}),
          },
        }),
  );

  if (project === null) {
    return (
      <SettingsSection title={gt`Wiki & knowledge`}>
        <Text textRole="footnote" className="p-4 text-foreground-muted">
          {gt`No projects are registered in the context-agent app yet. Open a project first to inspect its LLM wiki and knowledge base.`}
        </Text>
      </SettingsSection>
    );
  }

  const projectActions: MenuAction[] = projects.map((candidate) => ({
    id: candidate.id,
    title: candidate.name,
    state: candidate.id === project.id ? "on" : "off",
  }));

  const modeOptions: ReadonlyArray<{ readonly value: ViewMode; readonly label: string }> = [
    { value: "wiki", label: gt`LLM wiki` },
    { value: "memory", label: gt`Knowledge base` },
  ];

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

  const overlayActions: MenuAction[] = [
    { id: "base", title: gt`Base wiki`, state: selectedGoalOverlay === "base" ? "on" : "off" },
    ...(wikiData?.overlays ?? []).map((overlay): MenuAction => ({
      id: overlay.goalInstanceId,
      title: `${
        overlay.sessionTitle ??
        (overlay.goalInstanceId.startsWith("wiki-distill:")
          ? gt`Memory distillation`
          : overlay.goalInstanceId)
      } · ${m(WIKI_OVERLAY_STATUS_LABELS[overlay.status])}`,
      state: selectedGoalOverlay === overlay.goalInstanceId ? "on" : "off",
    })),
  ];

  return (
    <>
      <SettingsSection title={gt`Wiki & knowledge`}>
        <View className="gap-3 px-4 py-3">
          <View className="flex-row items-center justify-between gap-2">
            <View className="min-w-0 flex-1 gap-0.5">
              <Text textRole="body" className="text-foreground">
                {gt`Project`}
              </Text>
              <Text textRole="caption" className="text-foreground-muted" numberOfLines={1}>
                {project.root}
              </Text>
            </View>
            <Menu
              title={gt`Project`}
              actions={projectActions}
              onPressAction={({ nativeEvent }) => {
                setChosenProjectId(nativeEvent.event);
                setSelectedGoalOverlay("base");
                setSelectedNodeId(null);
                setCameFromWiki(false);
              }}
            >
              <Chip label={project.name} trailingIcon="chevron.down" />
            </Menu>
          </View>
          <SegmentedControl
            options={modeOptions}
            selected={mode}
            onSelect={(next) => {
              setMode(next);
              if (next === "wiki") setCameFromWiki(false);
            }}
          />
        </View>
      </SettingsSection>

      {mode === "memory" ? (
        <ContextAgentMobileMemoryBrowser
          environmentId={environmentId}
          instanceId={instanceId}
          projectId={project.id}
          selectedNodeId={selectedNodeId}
          onSelectNode={setSelectedNodeId}
          onError={onError}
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
      ) : wikiUnsupported ? (
        <SettingsSection title={gt`LLM wiki`}>
          <Text textRole="footnote" className="p-4 text-foreground-muted">
            {gt`Update and restart the context-agent app to inspect project-level LLM wiki records, stakeholder questions, and background knowledge.`}
          </Text>
        </SettingsSection>
      ) : wikiQuery.error !== null ? (
        <Notice tone="danger" message={wikiQuery.error} />
      ) : wikiData === null ? (
        <View className="flex-row items-center gap-2 px-2 py-4">
          <AppActivityIndicator size="small" />
          <Text textRole="footnote" className="text-foreground-muted">
            {gt`Loading LLM wiki…`}
          </Text>
        </View>
      ) : (
        <>
          <SettingsSection title={gt`LLM wiki`}>
            <View className="gap-3 px-4 py-3">
              <View className="flex-row flex-wrap gap-1.5">
                <Chip size="small" label={`${gt`Base`} r${wikiData.baseRevision}`} />
                {wikiData.overlayStatus ? (
                  <Chip
                    size="small"
                    label={m(WIKI_OVERLAY_STATUS_LABELS[wikiData.overlayStatus])}
                  />
                ) : null}
                <Chip
                  size="small"
                  selected={openQuestionsCount > 0}
                  label={`${gt`Open PM questions`}: ${openQuestionsCount}`}
                />
                <Chip size="small" label={`${gt`Domain rules`}: ${totalRuleCount}`} />
                <Chip
                  size="small"
                  label={`${gt`Knowledge`}: ${wikiData.knowledgeArticles.length}`}
                />
                <Chip
                  size="small"
                  label={`${gt`ADRs`}: ${wikiData.adrs.length - supersededAdrCount} / ${wikiData.adrs.length}`}
                />
                <Chip size="small" label={`${gt`Glossary`}: ${wikiData.glossaryTerms.length}`} />
                {wikiData.challengedProvenance.length > 0 ? (
                  <Chip
                    size="small"
                    selected
                    label={`${gt`Challenged provenance`}: ${wikiData.challengedProvenance.length}`}
                  />
                ) : null}
              </View>

              <Menu
                title={gt`Wiki revision lens`}
                actions={overlayActions}
                onPressAction={({ nativeEvent }) => setSelectedGoalOverlay(nativeEvent.event)}
              >
                <Chip
                  label={
                    selectedGoalOverlay === "base"
                      ? gt`Base wiki`
                      : (wikiData.overlays.find(
                          (entry) => entry.goalInstanceId === selectedGoalOverlay,
                        )?.sessionTitle ?? selectedGoalOverlay)
                  }
                  trailingIcon="chevron.down"
                />
              </Menu>

              <AppTextInput
                accessibilityLabel={gt`Filter LLM wiki`}
                placeholder={gt`Filter rules, knowledge, ADRs, questions, or terms…`}
                value={wikiFilter}
                onChangeText={setWikiFilter}
              />

              <View className="flex-row flex-wrap gap-2">
                {fullMarkdown ? (
                  <Button
                    size="compact"
                    icon="doc.on.doc"
                    label={gt`Copy wiki markdown`}
                    onPress={() => {
                      copyTextWithHaptic(fullMarkdown, { target: "wiki markdown" });
                      onNotify(gt`Copied`);
                    }}
                  />
                ) : null}
                <Button
                  size="compact"
                  icon="arrow.clockwise"
                  label={gt`Refresh`}
                  onPress={wikiQuery.refresh}
                />
              </View>

              {wikiData.domainPages.length === 0 &&
              wikiData.knowledgeArticles.length === 0 &&
              wikiData.adrs.length === 0 &&
              wikiData.glossaryTerms.length === 0 ? (
                <View className="gap-2 rounded-xl border border-dashed border-border-subtle bg-subtle p-3">
                  <Text textRole="caption" className="text-foreground-muted">
                    {gt`No LLM Wiki entries yet. You can compile non-superseded project memory clusters into the Wiki from the Knowledge base tab.`}
                  </Text>
                  <Button
                    size="compact"
                    label={gt`Open batch compiler`}
                    onPress={() => setMode("memory")}
                  />
                </View>
              ) : null}

              {wikiData.conflicts.length > 0 ? (
                <View className="gap-1 rounded-xl border border-warning-border bg-card-alt p-3">
                  <Text textRole="footnote" className="font-t3-medium text-warning-foreground">
                    {gt`Overlay conflicts detected`} ({wikiData.conflicts.length})
                  </Text>
                  {wikiData.conflicts.map((conflict) => (
                    <Text
                      key={conflictKey(conflict)}
                      textRole="caption"
                      className="text-warning-foreground"
                    >
                      {conflict.kind}: {conflict.key}
                    </Text>
                  ))}
                </View>
              ) : null}

              <View className="flex-row flex-wrap gap-1.5">
                {(["all", "questions", "domain", "knowledge", "adr", "glossary"] as const).map(
                  (tab) => (
                    <Chip
                      key={tab}
                      size="small"
                      selected={section === tab}
                      label={sectionTabLabel(tab, gt)}
                      onPress={() => setSection(tab)}
                    />
                  ),
                )}
              </View>
            </View>
          </SettingsSection>

          {showSection("questions") ? (
            <SettingsSection
              title={`${gt`PM & stakeholder questions`} (${filteredQuestions.length})`}
            >
              <View className="gap-3 px-4 py-3">
                <View className="flex-row flex-wrap gap-1.5">
                  <Chip
                    size="small"
                    selected={onlyOpenQuestions}
                    label={onlyOpenQuestions ? gt`Needs attention only` : gt`All questions`}
                    onPress={() => setOnlyOpenQuestions((current) => !current)}
                  />
                  {wikiData.openAllCopyText ? (
                    <Button
                      size="compact"
                      icon="doc.on.doc"
                      label={gt`Copy all open`}
                      onPress={() => {
                        copyTextWithHaptic(wikiData.openAllCopyText, { target: "open questions" });
                        onNotify(gt`Copied`);
                      }}
                    />
                  ) : null}
                </View>

                {roles.length > 0 ? (
                  <View className="flex-row flex-wrap gap-1.5">
                    <Chip
                      size="small"
                      selected={roleFilter === "all"}
                      label={gt`All roles`}
                      onPress={() => setRoleFilter("all")}
                    />
                    {roles.map((role) => (
                      <Chip
                        key={role}
                        size="small"
                        selected={roleFilter === role}
                        label={role}
                        onPress={() => setRoleFilter(role)}
                      />
                    ))}
                    {wikiData.openBundles.map((bundle) => (
                      <Button
                        key={bundle.recipientRole}
                        size="compact"
                        icon="doc.on.doc"
                        label={`${gt`Copy for`} ${bundle.recipientRole}`}
                        onPress={() => {
                          copyTextWithHaptic(bundle.copyText, { target: "role question bundle" });
                          onNotify(gt`Copied`);
                        }}
                      />
                    ))}
                  </View>
                ) : null}

                {filteredQuestions.length === 0 ? (
                  <Text textRole="footnote" className="text-foreground-muted">
                    {gt`No stakeholder questions match the current filter.`}
                  </Text>
                ) : (
                  filteredQuestions.map((entry) => (
                    <ProjectQuestionCard
                      key={`${entry.goalInstanceId}-${entry.question.questionId}`}
                      entry={entry}
                      highlighted={highlightedQuestion === entry.question.questionId}
                      environmentId={environmentId}
                      instanceId={instanceId}
                      onJumpRule={jumpToDomainRule}
                      onAnswered={() => {
                        onNotify(gt`Answer saved`);
                        wikiQuery.refresh();
                      }}
                      onError={onError}
                      onNotify={onNotify}
                    />
                  ))
                )}

                {wikiData.assumptions.length > 0 ? (
                  <View className="gap-2 rounded-xl border border-border-subtle bg-subtle p-3">
                    <Text textRole="footnote" className="font-t3-medium text-foreground">
                      {gt`Recorded agent assumptions`} ({wikiData.assumptions.length})
                    </Text>
                    {wikiData.assumptions.map((entry) => (
                      <View
                        key={`${entry.goalInstanceId}-${entry.assumption.assumptionId}`}
                        className="gap-0.5 border-t border-border-subtle pt-2"
                      >
                        <Text textRole="footnote" className="font-t3-medium text-foreground">
                          {entry.assumption.summary}
                        </Text>
                        <Text textRole="caption" className="text-foreground-muted">
                          {entry.assumption.recordedBy}
                          {entry.sessionTitle ? ` · ${entry.sessionTitle}` : ""}
                        </Text>
                        <Text textRole="caption" className="text-foreground-muted">
                          {entry.assumption.rationale}
                        </Text>
                      </View>
                    ))}
                  </View>
                ) : null}
              </View>
            </SettingsSection>
          ) : null}

          {showSection("domain") ? (
            <SettingsSection
              title={`${gt`Domain rules (normative)`} (${filteredDomainPages.length})`}
            >
              <View className="gap-3 px-4 py-3">
                {filteredDomainPages.length === 0 ? (
                  <Text textRole="footnote" className="text-foreground-muted">
                    {gt`No domain pages recorded yet. Normative product rules free of code paths live here.`}
                  </Text>
                ) : (
                  filteredDomainPages.map((page) => (
                    <View
                      key={page.slug}
                      className="gap-2 rounded-xl border border-border-subtle bg-subtle p-3"
                    >
                      <View className="flex-row flex-wrap items-center gap-1.5">
                        <Text textRole="body" className="font-t3-medium text-foreground">
                          {page.title}
                        </Text>
                        <Text textRole="caption" className="font-mono text-foreground-muted">
                          {page.slug}
                        </Text>
                        {page.fromOverlay ? (
                          <Chip size="small" label={gt`Changed in overlay`} />
                        ) : null}
                      </View>
                      {page.summary ? (
                        <Text textRole="footnote" className="text-foreground-muted">
                          {page.summary}
                        </Text>
                      ) : null}
                      {page.rules.map((rule) => {
                        const ruleKey = `${rule.slug}/${rule.ruleId}`;
                        const affecting = openQuestionsAffecting(ruleKey);
                        return (
                          <View
                            key={ruleKey}
                            className={cn(
                              "gap-1.5 rounded-lg border p-2.5",
                              highlightedRule === ruleKey
                                ? "border-focus bg-card-alt"
                                : "border-border-subtle bg-grouped-card",
                            )}
                          >
                            <View className="flex-row flex-wrap items-center gap-1.5">
                              <Chip size="small" label={rule.ruleId} />
                              {rule.specAnchor ? (
                                <Chip
                                  size="small"
                                  label={`${rule.specAnchor.specKind}: ${rule.specAnchor.specRef}`}
                                />
                              ) : null}
                            </View>
                            <Text selectable textRole="footnote" className="text-foreground">
                              {rule.body}
                            </Text>
                            <ProvenanceBlock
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
                              <View className="flex-row flex-wrap items-center gap-1.5">
                                <Text textRole="caption" className="text-warning-foreground">
                                  {gt`Open questions affecting this rule`}:
                                </Text>
                                {affecting.map((entry) => (
                                  <Chip
                                    key={entry.question.questionId}
                                    size="small"
                                    label={`#${entry.question.number} ${entry.question.recipientRole}`}
                                    onPress={() => jumpToQuestion(entry.question.questionId)}
                                  />
                                ))}
                              </View>
                            ) : null}
                          </View>
                        );
                      })}
                    </View>
                  ))
                )}
              </View>
            </SettingsSection>
          ) : null}

          {showSection("knowledge") ? (
            <SettingsSection
              title={`${gt`Background knowledge (non-normative)`} (${filteredKnowledge.length})`}
            >
              <View className="gap-3 px-4 py-3">
                {filteredKnowledge.length === 0 ? (
                  <Text textRole="footnote" className="text-foreground-muted">
                    {gt`No background knowledge articles yet. Following split-wiki's boundary, reusable non-normative facts live here while prescriptive rules live in Domain Rules and technical choices in ADRs.`}
                  </Text>
                ) : (
                  filteredKnowledge.map((article) => (
                    <View
                      key={article.slug}
                      className="gap-2 rounded-xl border border-border-subtle bg-subtle p-3"
                    >
                      <View className="flex-row flex-wrap items-center gap-1.5">
                        <Text textRole="body" className="font-t3-medium text-foreground">
                          {article.title}
                        </Text>
                        <Text textRole="caption" className="font-mono text-foreground-muted">
                          {article.slug}
                        </Text>
                        {article.fromOverlay ? (
                          <Chip size="small" label={gt`Changed in overlay`} />
                        ) : null}
                      </View>
                      <Text textRole="footnote" className="text-foreground-muted">
                        {article.summary}
                      </Text>
                      {article.body ? (
                        <Text selectable textRole="footnote" className="text-foreground">
                          {article.body}
                        </Text>
                      ) : null}
                      <Button
                        size="compact"
                        icon="doc.on.doc"
                        label={gt`Copy markdown`}
                        onPress={() => {
                          copyTextWithHaptic(
                            `# ${article.title}\n\n${article.summary}\n\n${article.body}`,
                            { target: "knowledge article" },
                          );
                          onNotify(gt`Copied`);
                        }}
                      />
                      {article.relatedDomainSlugs.length > 0 ? (
                        <View className="flex-row flex-wrap items-center gap-1.5">
                          <Text textRole="caption" className="text-foreground-muted">
                            {gt`Related domains`}:
                          </Text>
                          {article.relatedDomainSlugs.map((slug) => (
                            <Chip
                              key={slug}
                              size="small"
                              label={slug}
                              onPress={() => jumpToDomainSlug(slug)}
                            />
                          ))}
                        </View>
                      ) : null}
                      <ProvenanceBlock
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
                    </View>
                  ))
                )}
              </View>
            </SettingsSection>
          ) : null}

          {showSection("adr") ? (
            <SettingsSection
              title={`${gt`Architecture decisions (ADRs)`} (${filteredAdrs.length})`}
            >
              <View className="gap-3 px-4 py-3">
                {filteredAdrs.length === 0 ? (
                  <Text textRole="footnote" className="text-foreground-muted">
                    {gt`No ADRs recorded for this project yet.`}
                  </Text>
                ) : (
                  filteredAdrs.map((adr: ContextAgentWikiAdr) => {
                    const supersedes = supersedesMap.get(adr.adrId) ?? [];
                    return (
                      <View
                        key={adr.adrId}
                        className="gap-2 rounded-xl border border-border-subtle bg-subtle p-3"
                      >
                        <View className="flex-row flex-wrap items-center gap-1.5">
                          <Text textRole="caption" className="font-mono text-foreground-muted">
                            {adr.adrId}
                          </Text>
                          <Text textRole="body" className="font-t3-medium text-foreground">
                            {adr.title}
                          </Text>
                          <Chip
                            size="small"
                            selected={adr.status !== "accepted"}
                            label={
                              adr.status === "accepted"
                                ? gt`Accepted`
                                : adr.supersededBy
                                  ? `${gt`Superseded by`} ${adr.supersededBy}`
                                  : gt`Superseded`
                            }
                          />
                          {supersedes.map((oldId) => (
                            <Chip key={oldId} size="small" label={`${gt`Supersedes`} ${oldId}`} />
                          ))}
                          {adr.fromOverlay ? (
                            <Chip size="small" label={gt`Changed in overlay`} />
                          ) : null}
                        </View>
                        <Text selectable textRole="footnote" className="text-foreground-muted">
                          {gt`Problem`}: {adr.problem}
                        </Text>
                        <Text selectable textRole="footnote" className="text-foreground">
                          {gt`Decision`}: {adr.decision}
                        </Text>
                        {adr.rejectedAlternatives && adr.rejectedAlternatives.length > 0 ? (
                          <View className="gap-0.5">
                            <Text
                              textRole="caption"
                              className="font-t3-medium text-foreground-muted"
                            >
                              {gt`Rejected alternatives`}
                            </Text>
                            {adr.rejectedAlternatives.map((alt) => (
                              <Text
                                key={alt.alternative}
                                textRole="caption"
                                className="text-foreground-muted"
                              >
                                · {alt.alternative}: {alt.reason}
                              </Text>
                            ))}
                          </View>
                        ) : null}
                        {adr.invariants.length > 0 ? (
                          <View className="gap-0.5">
                            <Text
                              textRole="caption"
                              className="font-t3-medium text-foreground-muted"
                            >
                              {gt`Invariants`}
                            </Text>
                            {adr.invariants.map((invariant) => (
                              <Text key={invariant} textRole="caption" className="text-foreground">
                                · {invariant}
                              </Text>
                            ))}
                          </View>
                        ) : null}
                        {adr.relatedDomainSlugs.length > 0 ? (
                          <View className="flex-row flex-wrap items-center gap-1.5">
                            <Text textRole="caption" className="text-foreground-muted">
                              {gt`Related domains`}:
                            </Text>
                            {adr.relatedDomainSlugs.map((slug) => (
                              <Chip
                                key={slug}
                                size="small"
                                label={slug}
                                onPress={() => jumpToDomainSlug(slug)}
                              />
                            ))}
                          </View>
                        ) : null}
                        {adr.modulePaths.length > 0 ? (
                          <View className="flex-row flex-wrap gap-1">
                            {adr.modulePaths.map((modulePath) => (
                              <Chip key={modulePath} size="small" label={modulePath} />
                            ))}
                          </View>
                        ) : null}
                      </View>
                    );
                  })
                )}
              </View>
            </SettingsSection>
          ) : null}

          {showSection("glossary") ? (
            <SettingsSection title={`${gt`Domain glossary`} (${filteredGlossary.length})`}>
              <View className="gap-3 px-4 py-3">
                {filteredGlossary.length === 0 ? (
                  <Text textRole="footnote" className="text-foreground-muted">
                    {gt`No glossary terms recorded yet.`}
                  </Text>
                ) : (
                  filteredGlossary.map((entry) => (
                    <View
                      key={`${entry.domainTerm}-${entry.codeTerm}`}
                      className="gap-1.5 rounded-xl border border-border-subtle bg-subtle p-3"
                    >
                      <View className="flex-row flex-wrap items-center gap-1.5">
                        <Text textRole="body" className="font-t3-medium text-foreground">
                          {entry.domainTerm}
                        </Text>
                        <Text textRole="caption" className="text-foreground-muted">
                          ↔
                        </Text>
                        <Chip size="small" label={entry.codeTerm} />
                        {entry.fromOverlay ? (
                          <Chip size="small" label={gt`Changed in overlay`} />
                        ) : null}
                      </View>
                      <Text selectable textRole="footnote" className="text-foreground">
                        {entry.meaning}
                      </Text>
                      {entry.forbiddenSynonyms.length > 0 ? (
                        <View className="flex-row flex-wrap items-center gap-1.5">
                          <Text textRole="caption" className="text-foreground-muted">
                            {gt`Forbidden synonyms`}:
                          </Text>
                          {entry.forbiddenSynonyms.map((word) => (
                            <Chip key={word} size="small" selected label={word} />
                          ))}
                        </View>
                      ) : null}
                      {entry.provenance ? (
                        <ProvenanceBlock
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
                    </View>
                  ))
                )}
              </View>
            </SettingsSection>
          ) : null}
        </>
      )}
    </>
  );
}

function ProvenanceBlock({
  source,
  quote,
  nodeId,
  challenged,
  onInspectEvidence,
}: {
  readonly source: "user" | "memory" | "code_confirmed";
  readonly quote: string;
  readonly nodeId?: string | undefined;
  readonly challenged: ContextAgentChallengedProvenance | undefined;
  readonly onInspectEvidence: (nodeId: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <View className="gap-1.5">
      <View className="flex-row flex-wrap items-center gap-1.5">
        <Chip size="small" label={m(WIKI_PROVENANCE_LABELS[source])} />
        {quote ? (
          <Text textRole="caption" className="italic text-foreground-muted">
            “{quote}”
          </Text>
        ) : null}
      </View>
      {nodeId ? (
        <Button
          size="compact"
          icon="magnifyingglass"
          label={gt`Inspect evidence & trace`}
          onPress={() => onInspectEvidence(nodeId)}
        />
      ) : null}
      {challenged ? (
        <View className="flex-row items-start gap-1.5 rounded-lg border border-warning-border bg-card-alt p-2">
          <SymbolView
            name="exclamationmark.triangle"
            size={13}
            tintColorClassName="accent-warning-foreground"
          />
          <Text textRole="caption" className="min-w-0 flex-1 text-warning-foreground">
            {gt`Backing memory was corrected or retracted`} ({challenged.appliedCount} {gt`applied`}
            , {challenged.unconfirmedCount} {gt`unconfirmed`})
            {challenged.latestReason ? `: ${challenged.latestReason}` : ""}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function ProjectQuestionCard({
  entry,
  highlighted,
  environmentId,
  instanceId,
  onJumpRule,
  onAnswered,
  onError,
  onNotify,
}: {
  readonly entry: ContextAgentProjectQuestion;
  readonly highlighted: boolean;
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly onJumpRule: (ruleKey: string) => void;
  readonly onAnswered: () => void;
  readonly onError: (message: string) => void;
  readonly onNotify: (message: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const sendAnswer = useAtomCommand(contextAgentSettingsEnvironment.answerProjectQuestion, {
    reportFailure: false,
  });
  const { question } = entry;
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
  const statusText =
    resolution === null
      ? gt`Unanswered · running on default`
      : m(QUESTION_RESOLUTION_LABELS[resolution]);

  const submit = () => {
    if (entry.sessionId === null || submitting) return;
    setSubmitting(true);
    void sendAnswer({
      environmentId,
      input: {
        instanceId,
        sessionId: entry.sessionId,
        questionId: question.questionId,
        choiceId: selectedChoice,
        ...(note.trim().length > 0 ? { note: note.trim() } : {}),
      },
    }).then((result) => {
      setSubmitting(false);
      if (AsyncResult.isSuccess(result)) {
        setAnswering(false);
        setSuggestedFollowUp(result.value.suggestedGoal);
        onAnswered();
        return;
      }
      const failure = commandFailureMessage(result, gt`Could not save the answer`, m);
      if (failure !== null) onError(`${gt`Could not save the answer`}: ${failure}`);
    });
  };

  return (
    <View
      className={cn(
        "gap-2 rounded-xl border p-3",
        highlighted ? "border-focus bg-card-alt" : "border-border-subtle bg-subtle",
      )}
    >
      <View className="flex-row flex-wrap items-center gap-1.5">
        <Chip size="small" label={question.recipientRole} />
        <Chip size="small" label={m(QUESTION_ORIGIN_LABELS[question.origin])} />
        <Chip size="small" selected={resolution === null} label={statusText} />
      </View>
      <Text textRole="caption" className="text-foreground-muted">
        {entry.sessionTitle ?? entry.goalInstanceId}
      </Text>
      <Text selectable textRole="footnote" className="font-t3-medium text-foreground">
        #{question.number} {question.question}
      </Text>
      {question.context ? (
        <Text selectable textRole="caption" className="text-foreground-muted">
          {question.context}
        </Text>
      ) : null}

      <View className="gap-1.5">
        {question.choices.map((choice) => {
          const isChosen = question.answer?.choiceId === choice.id;
          const isDefault = question.defaultChoiceId === choice.id;
          return (
            <View key={choice.id} className="gap-0.5 rounded-lg bg-grouped-card p-2.5">
              <View className="flex-row flex-wrap items-center gap-1.5">
                <Text textRole="caption" className="font-t3-medium text-foreground">
                  {choice.label}
                </Text>
                {isChosen ? <Chip size="small" selected label={gt`Selected`} /> : null}
                {isDefault ? <Chip size="small" label={gt`Default`} /> : null}
              </View>
              <Text textRole="caption" className="text-foreground-muted">
                {gt`Experience`}: {choice.experience}
              </Text>
              <Text textRole="caption" className="text-foreground-muted">
                {gt`Build cost`}: {choice.buildCost}
              </Text>
            </View>
          );
        })}
      </View>

      {question.defaultRationale ? (
        <Text textRole="caption" className="text-foreground-muted">
          {gt`Default rationale`}: {question.defaultRationale}
        </Text>
      ) : null}
      {question.answer?.note ? (
        <Text textRole="caption" className="text-foreground">
          {gt`Stakeholder note`}: {question.answer.note}
        </Text>
      ) : null}

      {question.affectedRuleIds.length > 0 ? (
        <View className="flex-row flex-wrap items-center gap-1.5">
          <Text textRole="caption" className="text-foreground-muted">
            {gt`Affected rules`}:
          </Text>
          {question.affectedRuleIds.map((ruleKey) => (
            <Chip key={ruleKey} size="small" label={ruleKey} onPress={() => onJumpRule(ruleKey)} />
          ))}
        </View>
      ) : null}

      {suggestedFollowUp ? (
        <View className="gap-1.5 rounded-lg border border-warning-border bg-card-alt p-2.5">
          <Text textRole="caption" className="font-t3-medium text-warning-foreground">
            {gt`Suggested follow-up Goal (post-merge answer)`}
          </Text>
          <Text selectable textRole="footnote" className="text-foreground">
            {suggestedFollowUp.statement}
          </Text>
          <Text textRole="caption" className="text-foreground-muted">
            {suggestedFollowUp.rationale}
          </Text>
          <Button
            size="compact"
            icon="doc.on.doc"
            label={gt`Copy Goal`}
            onPress={() => {
              copyTextWithHaptic(suggestedFollowUp.statement, { target: "follow-up Goal" });
              onNotify(gt`Copied`);
            }}
          />
        </View>
      ) : null}

      {entry.sessionId !== null ? (
        <Button
          size="compact"
          label={answering ? gt`Cancel` : question.answer === null ? gt`Answer` : gt`Update answer`}
          onPress={() => setAnswering((open) => !open)}
        />
      ) : null}

      {answering ? (
        <View className="gap-2 rounded-lg bg-grouped-card p-2.5">
          <View className="flex-row flex-wrap gap-1.5">
            {question.choices.map((choice) => (
              <Chip
                key={choice.id}
                size="small"
                selected={selectedChoice === choice.id}
                label={choice.label}
                onPress={() => setSelectedChoice(choice.id)}
              />
            ))}
          </View>
          <AppTextInput
            accessibilityLabel={gt`Optional note from the stakeholder…`}
            placeholder={gt`Optional note from the stakeholder…`}
            multiline
            value={note}
            onChangeText={setNote}
          />
          <Button
            size="compact"
            tone="primary"
            loading={submitting}
            disabled={submitting}
            label={gt`Save answer`}
            onPress={submit}
          />
        </View>
      ) : null}
    </View>
  );
}
