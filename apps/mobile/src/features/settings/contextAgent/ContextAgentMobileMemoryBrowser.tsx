import {
  type ContextAgentAppSettings,
  ContextAgentKnowledgeTrackingState,
  type ContextAgentMemoryKindFilter,
  type ContextAgentMemorySearchItem,
  type ContextAgentProjectKnowledgeJobsData,
  ContextAgentProjectKnowledgeJobCommand as ProjectKnowledgeJobCommand,
  ContextAgentProjectMemoryResult,
} from "@t3tools/contracts/contextAgentSettings";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { useGT } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text, AppTextInput } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { Chip } from "../../../components/ui/Chip";
import { Notice } from "../../../components/ui/Notice";
import { ThemedSwitch } from "../../../components/ui/ThemedSwitch";
import { cn } from "../../../lib/cn";
import { contextAgentSettingsEnvironment } from "../../../state/contextAgentSettings";
import { useEnvironmentQuery } from "../../../state/query";
import { SettingsSection } from "../components/SettingsSection";
import {
  type ContextAgentProjectTarget,
  useKnowledgeJobFailureText,
  useKnowledgeJobs,
} from "./contextAgentKnowledgeJobs";
import { ContextAgentMobileEvidenceSheet, nodeKindLabel } from "./ContextAgentMobileEvidenceSheet";
import {
  ContextAgentMobileProjectRow,
  useContextAgentProject,
} from "./ContextAgentMobileProjectRow";
import { formatMobileTimestamp } from "./ContextAgentMobileSettingsShell";

type Translate = ReturnType<typeof useGT>;

const isAvailableMemory = ContextAgentProjectMemoryResult.guards.Available;
const isUnsupportedMemory = ContextAgentProjectMemoryResult.guards.Unsupported;
const isRunningTracking = ContextAgentKnowledgeTrackingState.guards.Running;

const KIND_FILTERS: ReadonlyArray<ContextAgentMemoryKindFilter> = [
  "curated",
  "all",
  "topic",
  "note",
  "plan",
  "statement",
  "observation",
];

function kindFilterLabel(filter: ContextAgentMemoryKindFilter, gt: Translate): string {
  const labels: Record<ContextAgentMemoryKindFilter, string> = {
    curated: gt`Curated`,
    all: gt`All`,
    topic: gt`Topics`,
    note: gt`Notes`,
    statement: gt`Statements`,
    plan: gt`Plans`,
    observation: gt`Observations`,
  };
  return labels[filter];
}

function progressPercent(done: number, total: number): number {
  if (total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((done / total) * 100)));
}

function TrackingStatus({ jobsData }: { readonly jobsData: ContextAgentProjectKnowledgeJobsData }) {
  const gt = useGT();
  const failureText = useKnowledgeJobFailureText();
  return ContextAgentKnowledgeTrackingState.match(jobsData.tracking, {
    Idle: () => (
      <Text textRole="caption" className="text-foreground-muted">
        {jobsData.coverage.unqueuedStatements + jobsData.coverage.pendingStatements > 0
          ? gt`Backlog ready: ${{ count: (jobsData.coverage.unqueuedStatements + jobsData.coverage.pendingStatements).toLocaleString() }} statements waiting to be tracked.`
          : gt`All eligible user statements are queued and tracked.`}
      </Text>
    ),
    Running: ({ phase, done, total, topicsAdded, correctionsAdded, failedInRun }) => (
      <View className="gap-1.5">
        <Text textRole="caption" className="text-foreground">
          {phase === "indexing"
            ? gt`Indexing lexical & vector backlog…`
            : gt`Tracking provenance: ${{ done: done.toLocaleString() }} / ${{ total: total.toLocaleString() }} statements`}
        </Text>
        {phase === "interpreting" && total > 0 ? (
          <View className="h-1.5 w-full overflow-hidden rounded-full bg-subtle">
            <View
              className="h-full bg-focus"
              style={{ width: `${progressPercent(done, total)}%` }}
            />
          </View>
        ) : null}
        <Text textRole="caption" className="text-foreground-muted">
          {gt`+${{ topics: topicsAdded.toLocaleString() }} topics · +${{ corrections: correctionsAdded.toLocaleString() }} corrections · ${{ failed: failedInRun.toLocaleString() }} failed`}
        </Text>
      </View>
    ),
    Completed: ({ processed, topicsAdded, correctionsAdded, failedInRun }) => (
      <Text textRole="caption" className="text-foreground-muted">
        {gt`Last run processed ${{ processed: processed.toLocaleString() }} statements (+${{ topics: topicsAdded.toLocaleString() }} topics, +${{ corrections: correctionsAdded.toLocaleString() }} corrections, ${{ failed: failedInRun.toLocaleString() }} failed).`}
      </Text>
    ),
    Failed: ({ failure, processed }) => (
      <Text textRole="caption" className="text-danger-foreground">
        {`${failureText(failure)} (${processed.toLocaleString()})`}
      </Text>
    ),
    Stopped: ({ processed }) => (
      <Text textRole="caption" className="text-foreground-muted">
        {gt`Stopped after processing ${{ processed: processed.toLocaleString() }} statements.`}
      </Text>
    ),
  });
}

function SnippetText({ item }: { readonly item: ContextAgentMemorySearchItem }) {
  if (
    item.matchedSpan === null ||
    item.matchedSpan.length <= 0 ||
    item.matchedSpan.offset < 0 ||
    item.matchedSpan.offset >= item.snippet.length
  ) {
    return (
      <Text selectable textRole="footnote" className="text-foreground">
        {item.snippet}
      </Text>
    );
  }
  const start = item.matchedSpan.offset;
  const end = Math.min(item.snippet.length, start + item.matchedSpan.length);
  return (
    <Text selectable textRole="footnote" className="text-foreground">
      {item.snippet.slice(0, start)}
      <Text textRole="footnote" className="bg-card-alt font-t3-bold text-warning-foreground">
        {item.snippet.slice(start, end)}
      </Text>
      {item.snippet.slice(end)}
    </Text>
  );
}

/** The project's stored memories to search and browse, and the job that finds their topics. */
export function ContextAgentMobileMemoryBrowser(props: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly settings: ContextAgentAppSettings;
  readonly onError: (message: string) => void;
}) {
  const { projects, project, chooseProject } = useContextAgentProject(
    props.settings,
    props.environmentId,
  );
  if (project === null) return null;
  return (
    <ProjectMemory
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
      onError={props.onError}
    />
  );
}

function ProjectMemory(props: {
  readonly target: ContextAgentProjectTarget;
  readonly projectRow: ReactNode;
  readonly onError: (message: string) => void;
}) {
  const { environmentId, instanceId, projectId } = props.target;
  const gt = useGT();
  const [draftQuery, setDraftQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<ContextAgentMemoryKindFilter>("curated");
  const [activeTopic, setActiveTopic] = useState<string | null>(null);
  const [crossProject, setCrossProject] = useState(false);
  const [challengedOnly, setChallengedOnly] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const currentKey = `${projectId}|${submittedQuery}|${kindFilter}|${activeTopic ?? ""}|${challengedOnly}|${crossProject}`;
  const [pageState, setPageState] = useState<{
    readonly key: string;
    readonly cursor: number | null;
    readonly accumulated: ReadonlyArray<ContextAgentMemorySearchItem>;
  }>({ key: currentKey, cursor: null, accumulated: [] });

  const priorItems = pageState.key === currentKey ? pageState.accumulated : [];
  const requestBeforeSeq = pageState.key === currentKey ? pageState.cursor : null;

  const memoryQuery = useEnvironmentQuery(
    contextAgentSettingsEnvironment.projectMemory({
      environmentId,
      input: {
        instanceId,
        projectId,
        ...(submittedQuery.length > 0 ? { query: submittedQuery } : {}),
        kind: kindFilter,
        ...(activeTopic !== null ? { topic: activeTopic } : {}),
        ...(requestBeforeSeq !== null ? { beforeSeq: requestBeforeSeq } : {}),
        crossProject,
        challengedOnly,
        limit: 40,
      },
    }),
  );

  const knowledgeJobs = useKnowledgeJobs(props.target, {
    onChanged: memoryQuery.refresh,
    onError: props.onError,
  });

  const memoryData =
    memoryQuery.data !== null && isAvailableMemory(memoryQuery.data)
      ? memoryQuery.data.memory
      : null;
  const isUnsupported = memoryQuery.data !== null && isUnsupportedMemory(memoryQuery.data);

  const { jobs, pending: jobPending } = knowledgeJobs;
  const trackingRunning = jobs !== null && isRunningTracking(jobs.tracking);

  const visibleItems: Array<ContextAgentMemorySearchItem> = [];
  const seenNodeKeys = new Set<string>();
  for (const item of [...priorItems, ...(memoryData?.items ?? [])]) {
    const itemKey = `${item.projectId}-${item.nodeId}`;
    if (seenNodeKeys.has(itemKey)) continue;
    seenNodeKeys.add(itemKey);
    visibleItems.push(item);
  }

  const toggleTopic = (label: string) => {
    setActiveTopic((current) =>
      current !== null && current.toLowerCase() === label.toLowerCase() ? null : label,
    );
  };

  return (
    <>
      <SettingsSection title={gt`Project memory`}>
        {props.projectRow}
        {knowledgeJobs.error !== null ? (
          <Notice tone="danger" message={knowledgeJobs.error} />
        ) : null}
        {jobs === null ? null : (
          <View className="gap-2 border-t border-border-subtle px-4 py-3">
            <Text textRole="body" className="text-foreground">
              {gt`Find topics and corrections`}
            </Text>
            <Text textRole="footnote" className="text-foreground-muted">
              {gt`Reads what you said in this project, so search follows topics and later corrections.`}
            </Text>
            <TrackingStatus jobsData={jobs} />
            {trackingRunning ? (
              <Button
                size="compact"
                label={gt`Stop`}
                disabled={jobPending}
                onPress={() =>
                  void knowledgeJobs.run(
                    ProjectKnowledgeJobCommand.cases.StopTracking.make({}),
                    gt`Could not stop batch tracking`,
                  )
                }
              />
            ) : (
              <Button
                size="compact"
                label={gt`Start tracking`}
                disabled={jobPending}
                onPress={() =>
                  void knowledgeJobs.run(
                    ProjectKnowledgeJobCommand.cases.StartTracking.make({ retryFailed: true }),
                    gt`Could not start batch tracking`,
                  )
                }
              />
            )}
          </View>
        )}
      </SettingsSection>

      <SettingsSection title={gt`Stored memories`}>
        <View className="gap-3 px-4 py-3">
          {isUnsupported ? (
            <Text textRole="footnote" className="text-foreground-muted">
              {gt`Update and restart the context-agent app to browse and search the project knowledge base.`}
            </Text>
          ) : null}

          {memoryData !== null ? (
            <View className="flex-row flex-wrap gap-1.5">
              <Chip
                size="small"
                label={`${gt`Total nodes`}: ${memoryData.counts.totalNodes.toLocaleString()}`}
              />
              <Chip
                size="small"
                label={`${gt`Topics`}: ${memoryData.counts.topicCount.toLocaleString()}`}
              />
              <Chip
                size="small"
                label={`${gt`Notes`}: ${memoryData.counts.noteCount.toLocaleString()}`}
              />
              <Chip
                size="small"
                label={`${gt`Plans`}: ${memoryData.counts.planCount.toLocaleString()}`}
              />
              <Chip
                size="small"
                selected={memoryData.counts.challengedCount > 0}
                label={`${gt`Corrected / Challenged`}: ${memoryData.counts.challengedCount.toLocaleString()}`}
              />
            </View>
          ) : null}

          <AppTextInput
            accessibilityLabel={gt`Search knowledge base`}
            placeholder={gt`Search memory semantically or by keyword…`}
            value={draftQuery}
            returnKeyType="search"
            onChangeText={setDraftQuery}
            onSubmitEditing={() => setSubmittedQuery(draftQuery.trim())}
          />

          <View className="flex-row flex-wrap gap-2">
            <Button
              size="compact"
              tone="primary"
              icon="magnifyingglass"
              label={gt`Search`}
              disabled={memoryQuery.isPending}
              onPress={() => setSubmittedQuery(draftQuery.trim())}
            />
            {submittedQuery.length > 0 ? (
              <Button
                size="compact"
                label={gt`Clear`}
                onPress={() => {
                  setDraftQuery("");
                  setSubmittedQuery("");
                }}
              />
            ) : null}
            <Button
              size="compact"
              icon="arrow.clockwise"
              label={gt`Refresh`}
              onPress={() => {
                memoryQuery.refresh();
                knowledgeJobs.refresh();
              }}
            />
          </View>

          <View className="flex-row flex-wrap gap-1.5">
            {KIND_FILTERS.map((filter) => (
              <Chip
                key={filter}
                size="small"
                selected={kindFilter === filter}
                label={kindFilterLabel(filter, gt)}
                onPress={() => setKindFilter(filter)}
              />
            ))}
            <Chip
              size="small"
              selected={challengedOnly}
              label={gt`Corrected / Challenged only`}
              onPress={() => setChallengedOnly((current) => !current)}
            />
          </View>

          {memoryData !== null && memoryData.topTopics.length > 0 ? (
            <View className="gap-1.5">
              <Text textRole="caption" className="text-foreground-muted">
                {gt`Top topics`}
              </Text>
              <View className="flex-row flex-wrap gap-1.5">
                {memoryData.topTopics.map((topic) => (
                  <Chip
                    key={topic.topicId}
                    size="small"
                    selected={
                      activeTopic !== null &&
                      activeTopic.toLowerCase() === topic.label.toLowerCase()
                    }
                    label={`${topic.label} (${topic.linkedCount.toLocaleString()})`}
                    onPress={() => toggleTopic(topic.label)}
                  />
                ))}
              </View>
            </View>
          ) : null}

          {activeTopic !== null ? (
            <View className="flex-row items-center justify-between gap-2 rounded-xl border border-focus bg-card-alt px-3 py-2">
              <Text textRole="caption" className="min-w-0 flex-1 text-foreground">
                {gt`Topic filter`}: {activeTopic}
              </Text>
              <Button
                size="compact"
                tone="text"
                label={gt`Clear topic`}
                onPress={() => setActiveTopic(null)}
              />
            </View>
          ) : null}

          <View className="flex-row items-center justify-between gap-2 border-t border-border-subtle pt-2">
            <Text textRole="footnote" className="min-w-0 flex-1 text-foreground-muted">
              {gt`Include allowed projects`}
            </Text>
            <ThemedSwitch
              accessibilityLabel={gt`Include allowed projects`}
              value={crossProject}
              onValueChange={setCrossProject}
            />
          </View>
        </View>
      </SettingsSection>

      <SettingsSection title={gt`Results`}>
        <View className="gap-2 px-4 py-3">
          {memoryQuery.error !== null ? (
            <Notice tone="danger" message={memoryQuery.error} />
          ) : memoryData === null && visibleItems.length === 0 ? (
            memoryQuery.isPending ? (
              <View className="flex-row items-center gap-2 py-2">
                <AppActivityIndicator size="small" />
                <Text textRole="footnote" className="text-foreground-muted">
                  {gt`Loading knowledge base…`}
                </Text>
              </View>
            ) : null
          ) : visibleItems.length === 0 ? (
            <View className="gap-2">
              <Text textRole="footnote" className="text-foreground-muted">
                {memoryData?.mode === "search"
                  ? gt`No matching memory nodes were found for this query.`
                  : kindFilter === "curated" && activeTopic === null
                    ? gt`No curated notes, plans, or corrections yet. Start batch tracking above or switch to All to inspect raw messages.`
                    : gt`No stored memory nodes match the current filters yet.`}
              </Text>
              {memoryData?.mode === "browse" && kindFilter === "curated" && activeTopic === null ? (
                <Button
                  size="compact"
                  label={gt`Show all nodes`}
                  onPress={() => setKindFilter("all")}
                />
              ) : null}
            </View>
          ) : (
            <>
              {visibleItems.map((item) => {
                const selected = selectedNodeId === item.nodeId;
                return (
                  <View
                    key={`${item.projectId}-${item.nodeId}`}
                    className={cn(
                      "gap-2 rounded-xl border p-3",
                      selected ? "border-focus bg-card-alt" : "border-border-subtle bg-subtle",
                    )}
                  >
                    <View className="flex-row flex-wrap items-center gap-1.5">
                      <Chip size="small" label={nodeKindLabel(item.kind, gt)} />
                      {item.fromOtherProject ? (
                        <Chip size="small" label={item.projectName} />
                      ) : null}
                      {item.supersededBy.length > 0 ? (
                        <Chip
                          size="small"
                          selected
                          label={`${gt`Corrected`} (${item.supersededBy.length})`}
                        />
                      ) : null}
                      {item.unconfirmedChallenges.length > 0 ? (
                        <Chip
                          size="small"
                          label={`${gt`Unconfirmed challenge`} (${item.unconfirmedChallenges.length})`}
                        />
                      ) : null}
                    </View>
                    {item.sessionTitle ? (
                      <Text textRole="caption" className="text-foreground-muted">
                        {item.sessionTitle}
                      </Text>
                    ) : null}
                    <SnippetText item={item} />
                    <Text textRole="caption" className="font-mono text-foreground-muted">
                      {formatMobileTimestamp(item.createdAt)} · {item.nodeId}
                    </Text>
                    {item.topics.length > 0 ? (
                      <View className="flex-row flex-wrap gap-1">
                        {item.topics.map((topic) => (
                          <Chip
                            key={topic}
                            size="small"
                            selected={
                              activeTopic !== null &&
                              activeTopic.toLowerCase() === topic.toLowerCase()
                            }
                            label={topic}
                            onPress={() => toggleTopic(topic)}
                          />
                        ))}
                      </View>
                    ) : null}
                    <Button
                      size="compact"
                      tone={selected ? "primary" : "secondary"}
                      label={gt`Inspect evidence & trace`}
                      onPress={() => setSelectedNodeId(item.nodeId)}
                    />
                  </View>
                );
              })}

              {(memoryData !== null && memoryData.hasMore && memoryData.nextBeforeSeq !== null) ||
              (memoryData === null && memoryQuery.isPending && visibleItems.length > 0) ? (
                <Button
                  size="compact"
                  label={gt`Load more`}
                  disabled={memoryQuery.isPending || memoryData === null}
                  onPress={() => {
                    if (memoryData === null || memoryData.nextBeforeSeq === null) return;
                    setPageState({
                      key: currentKey,
                      cursor: memoryData.nextBeforeSeq,
                      accumulated: visibleItems,
                    });
                  }}
                />
              ) : null}
            </>
          )}
        </View>
      </SettingsSection>

      <ContextAgentMobileEvidenceSheet
        target={props.target}
        nodeId={selectedNodeId}
        crossProject={crossProject}
        onSelectNode={setSelectedNodeId}
      />
    </>
  );
}
