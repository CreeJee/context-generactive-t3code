import {
  type ContextAgentKnowledgeJobFailure,
  ContextAgentKnowledgeTrackingState,
  type ContextAgentMemoryEvidenceData,
  ContextAgentMemoryEvidenceResult,
  type ContextAgentMemoryKindFilter,
  type ContextAgentMemoryNodeKind,
  type ContextAgentMemorySearchItem,
  type ContextAgentProjectKnowledgeJobCommand,
  type ContextAgentProjectKnowledgeJobsData,
  ContextAgentProjectKnowledgeJobCommand as ProjectKnowledgeJobCommand,
  ContextAgentProjectKnowledgeJobsResult,
  ContextAgentProjectMemoryResult,
  ContextAgentWikiCompileState,
  type EnvironmentId,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { Chip } from "../../../components/ui/Chip";
import { Notice } from "../../../components/ui/Notice";
import { Sheet } from "../../../components/ui/Sheet";
import { SheetScrollView } from "../../../components/ui/SheetScrollView";
import { ThemedSwitch } from "../../../components/ui/ThemedSwitch";
import { cn } from "../../../lib/cn";
import { copyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { contextAgentSettingsEnvironment } from "../../../state/contextAgentSettings";
import { useEnvironmentQuery } from "../../../state/query";
import { useAtomCommand } from "../../../state/use-atom-command";
import { SettingsSection } from "../components/SettingsSection";
import { commandFailureMessage } from "./contextAgentModelChoices";
import { formatMobileTimestamp } from "./ContextAgentMobileSettingsShell";

type Translate = ReturnType<typeof useGT>;

const isAvailableMemory = ContextAgentProjectMemoryResult.guards.Available;
const isUnsupportedMemory = ContextAgentProjectMemoryResult.guards.Unsupported;
const isUnsupportedEvidence = ContextAgentMemoryEvidenceResult.guards.Unsupported;
const isNotFoundEvidence = ContextAgentMemoryEvidenceResult.guards.NotFound;
const isAvailableJobs = ContextAgentProjectKnowledgeJobsResult.guards.Available;
const isUnsupportedJobs = ContextAgentProjectKnowledgeJobsResult.guards.Unsupported;
const isRunningTracking = ContextAgentKnowledgeTrackingState.guards.Running;
const isRunningWiki = ContextAgentWikiCompileState.guards.Running;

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

function nodeKindLabel(kind: ContextAgentMemoryNodeKind, gt: Translate): string {
  const labels: Record<ContextAgentMemoryNodeKind, string> = {
    user: gt`User`,
    assistant: gt`Assistant`,
    tool_call: gt`Tool call`,
    tool_result: gt`Tool result`,
    file_observation: gt`File observation`,
    topic: gt`Topic`,
    note: gt`Note`,
    plan: gt`Plan`,
  };
  return labels[kind];
}

function jobFailureText(failure: ContextAgentKnowledgeJobFailure, gt: Translate): string {
  const labels: Record<ContextAgentKnowledgeJobFailure, string> = {
    storage: gt`Could not read or write project memory storage.`,
    embedding: gt`Embedding or text indexing failed during the job.`,
    modelUnavailable: gt`No signed-in model is available. Check provider sign-in and try again.`,
    modelUnreachable: gt`The model stopped answering twice in a row. Check your connection and try again.`,
    internal: gt`The batch job stopped unexpectedly. Try again.`,
    other: gt`The batch job could not finish. Try again.`,
  };
  return labels[failure];
}

function progressPercent(done: number, total: number): number {
  if (total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((done / total) * 100)));
}

function assessmentLabel(
  assessment: ContextAgentMemoryEvidenceData["assessment"],
  gt: Translate,
): { readonly label: string; readonly danger: boolean; readonly warning: boolean } {
  const map: Record<
    ContextAgentMemoryEvidenceData["assessment"],
    { readonly label: string; readonly danger: boolean; readonly warning: boolean }
  > = {
    no_recorded_change: { label: gt`No recorded change`, danger: false, warning: false },
    recorded_change: { label: gt`Corrected or retracted`, danger: true, warning: false },
    context_changed: { label: gt`Ancestor context changed`, danger: false, warning: true },
    unresolved: { label: gt`Unconfirmed challenge pending`, danger: false, warning: true },
    untraced: { label: gt`No provenance trace`, danger: false, warning: false },
  };
  return map[assessment];
}

function TrackingStatus({ jobsData }: { readonly jobsData: ContextAgentProjectKnowledgeJobsData }) {
  const gt = useGT();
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
        {`${jobFailureText(failure, gt)} (${processed.toLocaleString()})`}
      </Text>
    ),
    Stopped: ({ processed }) => (
      <Text textRole="caption" className="text-foreground-muted">
        {gt`Stopped after processing ${{ processed: processed.toLocaleString() }} statements.`}
      </Text>
    ),
  });
}

function WikiCompileStatus({ state }: { readonly state: ContextAgentWikiCompileState }) {
  const gt = useGT();
  return ContextAgentWikiCompileState.match(state, {
    Idle: () => (
      <Text textRole="caption" className="text-foreground-muted">
        {gt`Distills non-superseded notes, plans, corrections, and top topic clusters into Base LLM Wiki entries.`}
      </Text>
    ),
    Running: ({ phase, clustersDone, clustersTotal, entriesPrepared }) => (
      <View className="gap-1.5">
        <Text textRole="caption" className="text-foreground">
          {phase === "gathering"
            ? gt`Gathering non-superseded evidence clusters…`
            : phase === "saving_proposal"
              ? gt`Saving ${{ count: entriesPrepared.toLocaleString() }} entries as a proposal…`
              : gt`Distilling clusters: ${{ done: clustersDone.toLocaleString() }} / ${{ total: clustersTotal.toLocaleString() }}`}
        </Text>
        {phase === "proposing" && clustersTotal > 0 ? (
          <View className="h-1.5 w-full overflow-hidden rounded-full bg-subtle">
            <View
              className="h-full bg-focus"
              style={{ width: `${progressPercent(clustersDone, clustersTotal)}%` }}
            />
          </View>
        ) : null}
        <Text textRole="caption" className="text-foreground-muted">
          {gt`${{ count: entriesPrepared.toLocaleString() }} entries prepared`}
        </Text>
      </View>
    ),
    Completed: ({
      clustersProcessed,
      added,
      skippedImpure,
      skippedWithoutUserStatement,
      skippedNonReusableKnowledge,
    }) => {
      const addedEntries =
        added.domainPages +
        added.domainRules +
        added.knowledgeArticles +
        added.adrs +
        added.glossaryTerms;
      const skippedEntries =
        skippedImpure + skippedWithoutUserStatement + skippedNonReusableKnowledge;
      return (
        <Text textRole="caption" className="text-foreground-muted">
          {addedEntries === 0
            ? gt`Finished scanning ${{ clusters: clustersProcessed.toLocaleString() }} clusters; nothing new to propose (${{ skipped: skippedEntries.toLocaleString() }} skipped).`
            : gt`Proposed +${{ pages: added.domainPages }} pages, +${{ rules: added.domainRules }} rules, +${{ knowledge: added.knowledgeArticles }} knowledge, +${{ adrs: added.adrs }} ADRs, +${{ glossary: added.glossaryTerms }} glossary from ${{ clusters: clustersProcessed.toLocaleString() }} clusters (${{ skipped: skippedEntries.toLocaleString() }} skipped). They join the wiki once you approve them.`}
        </Text>
      );
    },
    Failed: ({ failure }) => (
      <Text textRole="caption" className="text-danger-foreground">
        {jobFailureText(failure, gt)}
      </Text>
    ),
    Stopped: () => (
      <Text textRole="caption" className="text-foreground-muted">
        {gt`LLM Wiki compilation was stopped before it proposed anything.`}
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

/**
 * Project Knowledge Base browser on mobile: batch provenance tracking, LLM Wiki compilation,
 * curated-first 60k-node browsing, interactive topic drill-down, cursor pagination, and a native
 * Evidence & Provenance Inspector sheet.
 */
export function ContextAgentMobileMemoryBrowser(props: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly projectId: string;
  readonly selectedNodeId: string | null;
  readonly onSelectNode: (nodeId: string | null) => void;
  readonly backToWiki?: (() => void) | undefined;
  readonly onOpenWiki?: (() => void) | undefined;
  readonly onError?: ((message: string) => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const [draftQuery, setDraftQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<ContextAgentMemoryKindFilter>("curated");
  const [activeTopic, setActiveTopic] = useState<string | null>(null);
  const [crossProject, setCrossProject] = useState(false);
  const [challengedOnly, setChallengedOnly] = useState(false);
  const [jobPending, setJobPending] = useState<"tracking" | "wiki" | null>(null);
  const [offsetByNode, setOffsetByNode] = useState<Readonly<Record<string, number>>>({});

  const currentKey = `${props.projectId}|${submittedQuery}|${kindFilter}|${activeTopic ?? ""}|${challengedOnly}|${crossProject}`;
  const [pageState, setPageState] = useState<{
    readonly key: string;
    readonly cursor: number | null;
    readonly accumulated: ReadonlyArray<ContextAgentMemorySearchItem>;
  }>({ key: currentKey, cursor: null, accumulated: [] });

  const priorItems = pageState.key === currentKey ? pageState.accumulated : [];
  const requestBeforeSeq = pageState.key === currentKey ? pageState.cursor : null;
  const currentOffset =
    props.selectedNodeId === null ? 0 : (offsetByNode[props.selectedNodeId] ?? 0);

  const memoryQuery = useEnvironmentQuery(
    contextAgentSettingsEnvironment.projectMemory({
      environmentId: props.environmentId,
      input: {
        instanceId: props.instanceId,
        projectId: props.projectId,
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

  const jobsQuery = useEnvironmentQuery(
    contextAgentSettingsEnvironment.projectKnowledgeJobs({
      environmentId: props.environmentId,
      input: {
        instanceId: props.instanceId,
        projectId: props.projectId,
      },
    }),
  );

  const runJob = useAtomCommand(contextAgentSettingsEnvironment.runProjectKnowledgeJob, {
    reportFailure: false,
  });

  const evidenceQuery = useEnvironmentQuery(
    props.selectedNodeId === null
      ? null
      : contextAgentSettingsEnvironment.memoryEvidence({
          environmentId: props.environmentId,
          input: {
            instanceId: props.instanceId,
            projectId: props.projectId,
            nodeId: props.selectedNodeId,
            offset: currentOffset,
            crossProject,
          },
        }),
  );

  const setNodeOffset = (nodeId: string, nextOffset: number) => {
    setOffsetByNode((current) => ({ ...current, [nodeId]: Math.max(0, nextOffset) }));
  };

  const memoryData =
    memoryQuery.data !== null && isAvailableMemory(memoryQuery.data)
      ? memoryQuery.data.memory
      : null;
  const isUnsupported = memoryQuery.data !== null && isUnsupportedMemory(memoryQuery.data);

  const jobsData =
    jobsQuery.data !== null && isAvailableJobs(jobsQuery.data) ? jobsQuery.data.jobs : null;
  const jobsUnsupported = jobsQuery.data !== null && isUnsupportedJobs(jobsQuery.data);
  const trackingRunning = jobsData !== null && isRunningTracking(jobsData.tracking);
  const wikiRunning = jobsData !== null && isRunningWiki(jobsData.wikiCompilation);

  const visibleItems: Array<ContextAgentMemorySearchItem> = [];
  const seenNodeKeys = new Set<string>();
  for (const item of [...priorItems, ...(memoryData?.items ?? [])]) {
    const itemKey = `${item.projectId}-${item.nodeId}`;
    if (seenNodeKeys.has(itemKey)) continue;
    seenNodeKeys.add(itemKey);
    visibleItems.push(item);
  }

  const sendJobCommand = (
    kind: "tracking" | "wiki",
    command: ContextAgentProjectKnowledgeJobCommand,
    failureTitle: string,
  ) => {
    setJobPending(kind);
    void runJob({
      environmentId: props.environmentId,
      input: {
        instanceId: props.instanceId,
        projectId: props.projectId,
        command,
      },
    }).then((result) => {
      setJobPending(null);
      const failure = commandFailureMessage(result, failureTitle, m);
      if (failure !== null && props.onError) {
        props.onError(failure);
      }
      jobsQuery.refresh();
      memoryQuery.refresh();
    });
  };

  const toggleTopic = (label: string) => {
    setActiveTopic((current) =>
      current !== null && current.toLowerCase() === label.toLowerCase() ? null : label,
    );
  };

  const inspectorBody: ReactNode = (() => {
    if (props.selectedNodeId === null) return null;
    if (evidenceQuery.error !== null) {
      return <Notice tone="danger" message={evidenceQuery.error} />;
    }
    if (evidenceQuery.data === null) {
      return (
        <View className="flex-row items-center gap-2 py-2">
          <AppActivityIndicator size="small" />
          <Text textRole="footnote" className="text-foreground-muted">
            {gt`Loading original evidence and provenance trace…`}
          </Text>
        </View>
      );
    }
    if (isUnsupportedEvidence(evidenceQuery.data)) {
      return (
        <Text textRole="footnote" className="text-foreground-muted">
          {gt`Update and restart the context-agent app to inspect original evidence and traces.`}
        </Text>
      );
    }
    if (isNotFoundEvidence(evidenceQuery.data)) {
      return (
        <Text textRole="footnote" className="text-foreground-muted">
          {gt`This memory node was not found or is outside the selected project recall scope.`}
        </Text>
      );
    }
    const detail = evidenceQuery.data.detail;
    const assessment = assessmentLabel(detail.assessment, gt);
    return (
      <View className="gap-3">
        <View className="flex-row flex-wrap items-center gap-2">
          {props.backToWiki ? (
            <Button
              size="compact"
              icon="chevron.left"
              label={gt`Back to Wiki`}
              onPress={props.backToWiki}
            />
          ) : null}
          <Chip size="small" label={nodeKindLabel(detail.kind, gt)} />
          <Chip
            size="small"
            selected={assessment.danger || assessment.warning}
            label={assessment.label}
          />
        </View>

        <Text selectable textRole="caption" className="font-mono text-foreground-muted">
          {detail.nodeId}
        </Text>
        <Text textRole="caption" className="text-foreground-muted">
          {gt`Recorded`}: {formatMobileTimestamp(detail.createdAt)} · {gt`Characters`}:{" "}
          {detail.offset}-{detail.endOffset} / {detail.totalChars}
        </Text>

        <View className="rounded-xl border border-border-subtle bg-subtle p-3">
          <Text selectable textRole="caption" className="font-mono text-foreground">
            {detail.text}
          </Text>
        </View>

        <View className="flex-row flex-wrap gap-2">
          <Button
            size="compact"
            icon="doc.on.doc"
            label={gt`Copy text`}
            onPress={() => copyTextWithHaptic(detail.text, { target: "memory evidence" })}
          />
          <Button
            size="compact"
            label={gt`Previous page`}
            disabled={detail.offset <= 0 || evidenceQuery.isPending}
            onPress={() => setNodeOffset(detail.nodeId, Math.max(0, detail.offset - 4_000))}
          />
          <Button
            size="compact"
            label={gt`Next page`}
            disabled={!detail.hasMore || detail.nextOffset === null || evidenceQuery.isPending}
            onPress={() => {
              if (detail.nextOffset !== null) setNodeOffset(detail.nodeId, detail.nextOffset);
            }}
          />
        </View>

        {detail.provenanceScopeLimited ? (
          <Text textRole="caption" className="text-foreground-muted">
            {gt`Some provenance nodes are outside the current recall scope.`}
          </Text>
        ) : null}

        {detail.trace.challengedBy.length > 0 ? (
          <View className="gap-2 rounded-xl border border-danger-border bg-subtle p-3">
            <View className="flex-row items-center gap-1.5">
              <SymbolView
                name="exclamationmark.triangle"
                size={14}
                tintColorClassName="accent-danger-foreground"
              />
              <Text textRole="footnote" className="font-t3-medium text-danger-foreground">
                {gt`Recorded corrections & retractions`} ({detail.trace.challengedBy.length})
              </Text>
            </View>
            {detail.trace.challengedBy.map((entry) => (
              <View
                key={`${entry.id}-${entry.target}-${entry.relation}`}
                className="gap-1.5 rounded-lg bg-grouped-card p-2.5"
              >
                <View className="flex-row flex-wrap items-center gap-1.5">
                  <Chip
                    size="small"
                    selected
                    label={entry.relation === "retracts" ? gt`Retracts` : gt`Corrects`}
                  />
                  <Text textRole="caption" className="font-mono text-foreground-muted">
                    {entry.id}
                  </Text>
                </View>
                {entry.reason ? (
                  <Text textRole="caption" className="text-foreground-muted">
                    {gt`Reason`}: {entry.reason}
                  </Text>
                ) : null}
                <Text selectable textRole="footnote" className="text-foreground">
                  {entry.snippet}
                </Text>
                <Button
                  size="compact"
                  label={gt`Jump to correcting statement`}
                  onPress={() => props.onSelectNode(entry.id)}
                />
              </View>
            ))}
          </View>
        ) : null}

        {detail.trace.unconfirmed.length > 0 ? (
          <View className="gap-2 rounded-xl border border-warning-border bg-card-alt p-3">
            <Text textRole="footnote" className="font-t3-medium text-warning-foreground">
              {gt`Unconfirmed possible changes`} ({detail.trace.unconfirmed.length})
            </Text>
            {detail.trace.unconfirmed.map((entry) => (
              <View
                key={`${entry.id}-${entry.target}-${entry.possibleRelation}`}
                className="gap-1.5 rounded-lg bg-grouped-card p-2.5"
              >
                <View className="flex-row flex-wrap items-center gap-1.5">
                  <Chip
                    size="small"
                    label={
                      entry.possibleRelation === "retracts" ? gt`May retract` : gt`May correct`
                    }
                  />
                  <Text textRole="caption" className="font-mono text-foreground-muted">
                    {entry.id}
                  </Text>
                </View>
                <Text textRole="caption" className="text-foreground-muted">
                  {gt`Reason`}: {entry.reason}
                </Text>
                <Text selectable textRole="footnote" className="text-foreground">
                  {entry.snippet}
                </Text>
                <Button
                  size="compact"
                  label={gt`Inspect node`}
                  onPress={() => props.onSelectNode(entry.id)}
                />
              </View>
            ))}
          </View>
        ) : null}

        {detail.trace.chain.length > 0 ? (
          <View className="gap-1.5">
            <Text textRole="caption" className="font-t3-medium text-foreground-muted">
              {gt`Causal provenance chain`}
            </Text>
            {detail.trace.chain.map((step, index) => (
              <Pressable
                key={step.id}
                accessibilityRole="button"
                onPress={() => props.onSelectNode(step.id)}
                className="gap-1 rounded-xl border border-border-subtle bg-subtle p-2.5 active:opacity-70"
              >
                <View className="flex-row flex-wrap items-center gap-1.5">
                  <Chip size="small" label={index === 0 ? gt`Selected` : `${index}`} />
                  <Chip size="small" label={nodeKindLabel(step.kind, gt)} />
                  <Text textRole="caption" className="font-mono text-foreground-muted">
                    {step.id}
                  </Text>
                </View>
                <Text textRole="footnote" numberOfLines={2} className="text-foreground">
                  {step.snippet}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>
    );
  })();

  return (
    <>
      <SettingsSection title={gt`Knowledge batch jobs`}>
        <View className="gap-3 px-4 py-3">
          {jobsUnsupported ? (
            <Text textRole="footnote" className="text-foreground-muted">
              {gt`Update and restart the context-agent app to run provenance batch tracking and LLM Wiki compilation.`}
            </Text>
          ) : jobsQuery.error !== null ? (
            <Notice tone="danger" message={jobsQuery.error} />
          ) : jobsData === null ? (
            jobsQuery.isPending ? (
              <View className="flex-row items-center gap-2 py-2">
                <AppActivityIndicator size="small" />
                <Text textRole="footnote" className="text-foreground-muted">
                  {gt`Loading batch job status…`}
                </Text>
              </View>
            ) : null
          ) : (
            <View className="gap-3">
              <View className="gap-2 rounded-xl border border-border-subtle bg-subtle p-3">
                <View className="flex-row items-start justify-between gap-2">
                  <View className="min-w-0 flex-1 gap-0.5">
                    <Text textRole="body" className="font-t3-medium text-foreground">
                      {gt`Provenance batch tracking`}
                    </Text>
                    <Text textRole="caption" className="text-foreground-muted">
                      {gt`Tracks topics and corrections across large node backlogs.`}
                    </Text>
                  </View>
                </View>
                <View className="flex-row flex-wrap gap-1.5">
                  <Chip
                    size="small"
                    label={`${gt`Tracked`}: ${jobsData.coverage.trackedStatements.toLocaleString()} / ${jobsData.coverage.eligibleStatements.toLocaleString()}`}
                  />
                  {jobsData.coverage.unqueuedStatements > 0 ? (
                    <Chip
                      size="small"
                      label={`${gt`Unqueued`}: ${jobsData.coverage.unqueuedStatements.toLocaleString()}`}
                    />
                  ) : null}
                  {jobsData.coverage.pendingStatements > 0 ? (
                    <Chip
                      size="small"
                      label={`${gt`Pending`}: ${jobsData.coverage.pendingStatements.toLocaleString()}`}
                    />
                  ) : null}
                  {jobsData.coverage.failedStatements > 0 ? (
                    <Chip
                      size="small"
                      selected
                      label={`${gt`Failed`}: ${jobsData.coverage.failedStatements.toLocaleString()}`}
                    />
                  ) : null}
                  {jobsData.coverage.unembeddedNodes > 0 ? (
                    <Chip
                      size="small"
                      label={`${gt`Unembedded`}: ${jobsData.coverage.unembeddedNodes.toLocaleString()}`}
                    />
                  ) : null}
                </View>
                <TrackingStatus jobsData={jobsData} />
                <View className="flex-row flex-wrap gap-2">
                  {trackingRunning ? (
                    <Button
                      size="compact"
                      label={gt`Stop`}
                      disabled={jobPending !== null}
                      onPress={() =>
                        sendJobCommand(
                          "tracking",
                          ProjectKnowledgeJobCommand.cases.StopTracking.make({}),
                          gt`Could not stop batch tracking`,
                        )
                      }
                    />
                  ) : (
                    <Button
                      size="compact"
                      tone="primary"
                      label={gt`Start tracking`}
                      disabled={jobPending !== null}
                      onPress={() =>
                        sendJobCommand(
                          "tracking",
                          ProjectKnowledgeJobCommand.cases.StartTracking.make({
                            retryFailed: true,
                          }),
                          gt`Could not start batch tracking`,
                        )
                      }
                    />
                  )}
                </View>
              </View>

              <View className="gap-2 rounded-xl border border-border-subtle bg-subtle p-3">
                <View className="gap-0.5">
                  <Text textRole="body" className="font-t3-medium text-foreground">
                    {gt`Compile into LLM Wiki`}
                  </Text>
                  <Text textRole="caption" className="text-foreground-muted">
                    {gt`Extracts pure domain rules, knowledge, ADRs, and glossary terms.`}
                  </Text>
                </View>
                <WikiCompileStatus state={jobsData.wikiCompilation} />
                <View className="flex-row flex-wrap gap-2">
                  {wikiRunning ? (
                    <Button
                      size="compact"
                      label={gt`Stop`}
                      disabled={jobPending !== null}
                      onPress={() =>
                        sendJobCommand(
                          "wiki",
                          ProjectKnowledgeJobCommand.cases.StopWiki.make({}),
                          gt`Could not stop LLM Wiki compilation`,
                        )
                      }
                    />
                  ) : (
                    <Button
                      size="compact"
                      tone="primary"
                      label={gt`Compile wiki`}
                      disabled={jobPending !== null}
                      onPress={() =>
                        sendJobCommand(
                          "wiki",
                          ProjectKnowledgeJobCommand.cases.StartWiki.make({}),
                          gt`Could not start LLM Wiki compilation`,
                        )
                      }
                    />
                  )}
                  {props.onOpenWiki ? (
                    <Button size="compact" label={gt`Open LLM Wiki`} onPress={props.onOpenWiki} />
                  ) : null}
                </View>
                {jobsData.pendingWikiProposals.map((proposal) => (
                  <View
                    key={proposal.proposalId}
                    className="gap-2 rounded-lg border border-border-subtle p-2.5"
                  >
                    <Text textRole="caption" className="text-foreground">
                      {gt`Proposed wiki entries waiting for your approval: ${{ count: proposal.entryCount.toLocaleString() }}`}
                    </Text>
                    <View className="flex-row flex-wrap gap-2">
                      <Button
                        size="compact"
                        tone="primary"
                        label={gt({
                          context: "verb, adds proposed wiki entries to the wiki",
                        })`Approve`}
                        disabled={jobPending !== null || wikiRunning}
                        onPress={() =>
                          sendJobCommand(
                            "wiki",
                            ProjectKnowledgeJobCommand.cases.ApproveWikiProposal.make({
                              proposalId: proposal.proposalId,
                            }),
                            gt`Could not approve the proposed wiki entries`,
                          )
                        }
                      />
                      <Button
                        size="compact"
                        label={gt({ context: "verb, throws away proposed wiki entries" })`Discard`}
                        disabled={jobPending !== null || wikiRunning}
                        onPress={() =>
                          sendJobCommand(
                            "wiki",
                            ProjectKnowledgeJobCommand.cases.DiscardWikiProposal.make({
                              proposalId: proposal.proposalId,
                            }),
                            gt`Could not discard the proposed wiki entries`,
                          )
                        }
                      />
                    </View>
                  </View>
                ))}
              </View>
            </View>
          )}
        </View>
      </SettingsSection>

      <SettingsSection title={gt`Knowledge base & memory search`}>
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
                jobsQuery.refresh();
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
                    ? gt`No curated notes, plans, or corrections yet. Start batch tracking above or switch to All to inspect raw turns.`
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
                const selected = props.selectedNodeId === item.nodeId;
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
                      onPress={() => props.onSelectNode(item.nodeId)}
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

      {props.selectedNodeId !== null ? (
        <Sheet title={gt`Evidence & trace`} onClose={() => props.onSelectNode(null)}>
          <SheetScrollView
            contentContainerStyle={{
              paddingHorizontal: 20,
              paddingTop: 12,
              gap: 16,
            }}
          >
            {inspectorBody}
          </SheetScrollView>
        </Sheet>
      ) : null}
    </>
  );
}
