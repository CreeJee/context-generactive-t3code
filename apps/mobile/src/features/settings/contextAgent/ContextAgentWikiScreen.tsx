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
import { useGT, useMessages } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { Chip } from "../../../components/ui/Chip";
import { Notice } from "../../../components/ui/Notice";
import { cn } from "../../../lib/cn";
import { copyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { contextAgentSettingsEnvironment } from "../../../state/contextAgentSettings";
import { useEnvironmentQuery } from "../../../state/query";
import { useAtomCommand } from "../../../state/use-atom-command";
import { SettingsSection } from "../components/SettingsSection";
import { type ContextAgentProjectTarget, useKnowledgeJobs } from "./contextAgentKnowledgeJobs";
import { ContextAgentMobileEvidenceSheet } from "./ContextAgentMobileEvidenceSheet";
import { ContextAgentMobileVocabulary } from "./ContextAgentMobileVocabulary";
import {
  ContextAgentMobileProjectRow,
  useContextAgentProject,
} from "./ContextAgentMobileProjectRow";
import { ContextAgentMobileSettingsShell } from "./ContextAgentMobileSettingsShell";
import {
  PendingWikiChanges,
  WikiCompileRow,
  WikiHistorySection,
} from "./ContextAgentMobileWikiChanges";
import { commandFailureMessage } from "./contextAgentModelChoices";

type WikiTab = "documents" | "decisions" | "vocabulary" | "questions";

const isAvailableWiki = ContextAgentProjectWikiResult.guards.Available;
const isUnsupportedWiki = ContextAgentProjectWikiResult.guards.Unsupported;

export function SettingsContextAgentWikiRouteScreen() {
  const gt = useGT();
  return (
    <ContextAgentMobileSettingsShell title={gt`Wiki`}>
      {({ target, settings, onNotify, onError }) => (
        <WikiPage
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

function WikiPage(props: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly settings: ContextAgentAppSettings;
  readonly onNotify: (message: string) => void;
  readonly onError: (message: string) => void;
}) {
  const gt = useGT();
  const { projects, project, chooseProject } = useContextAgentProject(
    props.settings,
    props.environmentId,
  );
  if (project === null) {
    return (
      <SettingsSection title={gt`Wiki`}>
        <Text textRole="footnote" className="p-4 text-foreground-muted">
          {gt`The context-agent app has no projects yet. Open one there first.`}
        </Text>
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
        <ContextAgentMobileProjectRow
          projects={projects}
          project={project}
          onChoose={chooseProject}
        />
      }
      onNotify={props.onNotify}
      onError={props.onError}
    />
  );
}

/**
 * A project's wiki: its documents, decisions, vocabulary and domain questions, always as the wiki now
 * stands. Changes that are not part of it yet wait above; the ones that joined are its history.
 */
function ProjectWiki({
  target,
  projectRow,
  onNotify,
  onError,
}: {
  readonly target: ContextAgentProjectTarget;
  readonly projectRow: ReactNode;
  readonly onNotify: (message: string) => void;
  readonly onError: (message: string) => void;
}) {
  const gt = useGT();
  const { environmentId, instanceId, projectId } = target;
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
  const knowledgeJobs = useKnowledgeJobs(target, { onChanged: wikiQuery.refresh, onError });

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
        {projectRow}
        <WikiCompileRow knowledgeJobs={knowledgeJobs} />
      </SettingsSection>

      {wikiUnsupported ? (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {gt`Update and restart the context-agent app to see the project's wiki.`}
        </Text>
      ) : wikiData === null ? (
        wikiQuery.error !== null ? (
          <View className="gap-2">
            <Notice tone="danger" message={wikiQuery.error} />
            <Button size="compact" label={gt`Try again`} onPress={wikiQuery.refresh} />
          </View>
        ) : (
          <View className="flex-row items-center gap-2 px-2 py-4">
            <AppActivityIndicator size="small" />
            <Text textRole="footnote" className="text-foreground-muted">
              {gt`Loading the wiki…`}
            </Text>
          </View>
        )
      ) : (
        <>
          {wikiQuery.error === null ? null : (
            <Notice
              tone="danger"
              message={`${gt`Could not read the wiki again, so this is how it was before.`} ${wikiQuery.error}`}
            />
          )}
          <PendingWikiChanges
            target={target}
            changes={pendingChanges}
            knowledgeJobs={knowledgeJobs}
          />

          <SettingsSection title={gt`Contents`}>
            <View className="gap-3 px-4 py-3">
              <View className="flex-row flex-wrap gap-1.5">
                {tabs.map((entry) => (
                  <Chip
                    key={entry.tab}
                    selected={tab === entry.tab}
                    label={entry.label}
                    onPress={() => setTab(entry.tab)}
                  />
                ))}
              </View>
              <AppTextInput
                accessibilityLabel={gt`Filter the wiki`}
                placeholder={gt`Filter this list…`}
                value={wikiFilter}
                onChangeText={setWikiFilter}
              />
              <View className="flex-row flex-wrap gap-2">
                {fullMarkdown ? (
                  <Button
                    size="compact"
                    icon="doc.on.doc"
                    label={gt`Copy as Markdown`}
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
            </View>
          </SettingsSection>

          {tab === "questions" ? (
            <SettingsSection title={`${gt`Domain questions`} (${filteredQuestions.length})`}>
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
                    {gt`No domain questions match the current filter.`}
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

          {tab === "documents" ? (
            <SettingsSection title={`${gt`Rules`} (${filteredDomainPages.length})`}>
              <View className="gap-3 px-4 py-3">
                {filteredDomainPages.length === 0 ? (
                  <Text textRole="footnote" className="text-foreground-muted">
                    {gt`No rules yet. What the product must do is recorded here.`}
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
                              onInspectEvidence={setEvidenceNodeId}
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

          {tab === "documents" ? (
            <SettingsSection title={`${gt`Background knowledge`} (${filteredKnowledge.length})`}>
              <View className="gap-3 px-4 py-3">
                {filteredKnowledge.length === 0 ? (
                  <Text textRole="footnote" className="text-foreground-muted">
                    {gt`No background knowledge yet. Facts that explain the product but are not rules are recorded here.`}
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
                        onInspectEvidence={setEvidenceNodeId}
                      />
                    </View>
                  ))
                )}
              </View>
            </SettingsSection>
          ) : null}

          {tab === "decisions" ? (
            <SettingsSection title={`${gt`Decisions (ADRs)`} (${filteredAdrs.length})`}>
              <View className="gap-3 px-4 py-3">
                {filteredAdrs.length === 0 ? (
                  <Text textRole="footnote" className="text-foreground-muted">
                    {gt`No ADRs recorded for this project yet.`}
                  </Text>
                ) : (
                  filteredAdrs.map((adr) => {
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

          {tab === "vocabulary" ? (
            <SettingsSection title={gt`Vocabulary`}>
              <View className="px-4 py-3">
                <ContextAgentMobileVocabulary
                  target={target}
                  vocabulary={vocabulary}
                  entries={filteredVocabulary}
                  editable={wikiData.vocabulary !== null}
                  openTerms={openVocabularyTerms}
                  setOpenTerms={setOpenVocabularyTerms}
                  onChanged={wikiQuery.refresh}
                  onError={onError}
                />
              </View>
            </SettingsSection>
          ) : null}

          <WikiHistorySection wiki={wikiData} />
        </>
      )}

      <ContextAgentMobileEvidenceSheet
        target={target}
        nodeId={evidenceNodeId}
        crossProject={false}
        onSelectNode={setEvidenceNodeId}
      />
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
          {gt`Answer note`}: {question.answer.note}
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
            accessibilityLabel={gt`Optional note for this answer…`}
            placeholder={gt`Optional note for this answer…`}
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
