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
import { useGT } from "gt-react";
import { PlayIcon, RefreshCwIcon, SearchIcon, SquareIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { contextAgentSettingsEnvironment } from "../../state/contextAgentSettings";
import { useEnvironmentQuery } from "../../state/query";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { ContextAgentEvidenceSheet, nodeKindLabel } from "./ContextAgentEvidenceSheet";
import {
  type ContextAgentProjectTarget,
  useKnowledgeJobFailureText,
  useKnowledgeJobs,
} from "./contextAgentKnowledgeJobs";
import { ContextAgentProjectRow, useContextAgentProject } from "./ContextAgentProjectRow";
import { SettingsRow, SettingsSection } from "./settingsLayout";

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

function SnippetText({ item }: { readonly item: ContextAgentMemorySearchItem }) {
  if (
    item.matchedSpan === null ||
    item.matchedSpan.length <= 0 ||
    item.matchedSpan.offset < 0 ||
    item.matchedSpan.offset >= item.snippet.length
  ) {
    return <p className="text-sm text-foreground/90 whitespace-pre-wrap">{item.snippet}</p>;
  }
  const start = item.matchedSpan.offset;
  const end = Math.min(item.snippet.length, start + item.matchedSpan.length);
  return (
    <p className="text-sm text-foreground/90 whitespace-pre-wrap">
      {item.snippet.slice(0, start)}
      <mark className="rounded-xs bg-warning/25 px-0.5 text-foreground">
        {item.snippet.slice(start, end)}
      </mark>
      {item.snippet.slice(end)}
    </p>
  );
}

function TrackingStatus({ jobsData }: { readonly jobsData: ContextAgentProjectKnowledgeJobsData }) {
  const gt = useGT();
  const failureText = useKnowledgeJobFailureText();
  return ContextAgentKnowledgeTrackingState.match(jobsData.tracking, {
    Idle: () =>
      jobsData.coverage.unqueuedStatements + jobsData.coverage.pendingStatements > 0
        ? gt`Backlog ready: ${{ count: (jobsData.coverage.unqueuedStatements + jobsData.coverage.pendingStatements).toLocaleString() }} statements waiting to be tracked.`
        : gt`All eligible user statements are queued and tracked.`,
    Running: ({ phase, done, total, topicsAdded, correctionsAdded, failedInRun }) => (
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-foreground">
          <span>
            {phase === "indexing"
              ? gt`Indexing lexical & vector backlog…`
              : gt`Tracking provenance: ${{ done: done.toLocaleString() }} / ${{ total: total.toLocaleString() }} statements`}
          </span>
          <span className="text-muted-foreground">
            {gt`+${{ topics: topicsAdded.toLocaleString() }} topics · +${{ corrections: correctionsAdded.toLocaleString() }} corrections · ${{ failed: failedInRun.toLocaleString() }} failed`}
          </span>
        </div>
        {phase === "interpreting" && total > 0 ? (
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full bg-primary transition-[width]"
              style={{ width: `${progressPercent(done, total)}%` }}
            />
          </div>
        ) : null}
      </div>
    ),
    Completed: ({ processed, topicsAdded, correctionsAdded, failedInRun }) =>
      gt`Last run processed ${{ processed: processed.toLocaleString() }} statements (+${{ topics: topicsAdded.toLocaleString() }} topics, +${{ corrections: correctionsAdded.toLocaleString() }} corrections, ${{ failed: failedInRun.toLocaleString() }} failed).`,
    Failed: ({ failure, processed }) => `${failureText(failure)} (${processed.toLocaleString()})`,
    Stopped: ({ processed }) =>
      gt`Stopped after processing ${{ processed: processed.toLocaleString() }} statements.`,
  });
}

/** The project's stored memories to search and browse, and the job that finds their topics. */
export function ContextAgentMemoryBrowser(props: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly settings: ContextAgentAppSettings;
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
        <ContextAgentProjectRow projects={projects} project={project} onChoose={chooseProject} />
      }
    />
  );
}

function ProjectMemory(props: {
  readonly target: ContextAgentProjectTarget;
  readonly projectRow: ReactNode;
}) {
  const { environmentId, instanceId, projectId } = props.target;
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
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

  const knowledgeJobs = useKnowledgeJobs(props.target, memoryQuery.refresh);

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
          <p className="p-4 text-xs text-destructive">{knowledgeJobs.error}</p>
        ) : null}
        {jobs === null ? null : (
          <SettingsRow
            title={gt`Find topics and corrections`}
            description={gt`Reads what you said in this project, so search follows topics and later corrections.`}
            status={<TrackingStatus jobsData={jobs} />}
            control={
              trackingRunning ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={jobPending}
                  onClick={() =>
                    void knowledgeJobs.run(
                      ProjectKnowledgeJobCommand.cases.StopTracking.make({}),
                      gt`Could not stop batch tracking`,
                    )
                  }
                >
                  <SquareIcon aria-hidden />
                  {gt`Stop`}
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={jobPending}
                  onClick={() =>
                    void knowledgeJobs.run(
                      ProjectKnowledgeJobCommand.cases.StartTracking.make({ retryFailed: true }),
                      gt`Could not start batch tracking`,
                    )
                  }
                >
                  <PlayIcon aria-hidden />
                  {gt`Start tracking`}
                </Button>
              )
            }
          />
        )}
      </SettingsSection>

      <SettingsSection title={gt`Stored memories`}>
        <div className="flex flex-col gap-3 p-3 sm:p-4">
          {isUnsupported ? (
            <p className="rounded-lg border border-border/70 p-3 text-sm text-muted-foreground">
              {gt`Update and restart the context-agent app to browse and search the project knowledge base.`}
            </p>
          ) : null}

          {memoryData !== null ? (
            <div className="flex flex-wrap gap-2 text-xs">
              <Badge variant="secondary" size="sm">
                {gt`Total nodes`}: {memoryData.counts.totalNodes.toLocaleString()}
              </Badge>
              <Badge variant="outline" size="sm">
                {gt`Topics`}: {memoryData.counts.topicCount.toLocaleString()}
              </Badge>
              <Badge variant="outline" size="sm">
                {gt`Notes`}: {memoryData.counts.noteCount.toLocaleString()}
              </Badge>
              <Badge variant="outline" size="sm">
                {gt`Plans`}: {memoryData.counts.planCount.toLocaleString()}
              </Badge>
              <Badge
                variant={memoryData.counts.challengedCount > 0 ? "warning" : "outline"}
                size="sm"
              >
                {gt`Corrected / Challenged`}: {memoryData.counts.challengedCount.toLocaleString()}
              </Badge>
            </div>
          ) : null}

          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              setSubmittedQuery(draftQuery.trim());
            }}
          >
            <div className="min-w-56 flex-1">
              <Input
                size="sm"
                value={draftQuery}
                placeholder={gt`Search memory semantically or by keyword…`}
                aria-label={gt`Search knowledge base`}
                onChange={(event) => setDraftQuery(event.target.value)}
              />
            </div>
            <Button size="sm" type="submit" disabled={memoryQuery.isPending}>
              <SearchIcon aria-hidden />
              {gt`Search`}
            </Button>
            {submittedQuery.length > 0 ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setDraftQuery("");
                  setSubmittedQuery("");
                }}
              >
                {gt`Clear`}
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                memoryQuery.refresh();
                knowledgeJobs.refresh();
              }}
            >
              <RefreshCwIcon aria-hidden />
              {gt`Refresh`}
            </Button>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {KIND_FILTERS.map((filter) => (
                <Button
                  key={filter}
                  size="xs"
                  variant={kindFilter === filter ? "default" : "outline"}
                  onClick={() => setKindFilter(filter)}
                >
                  {kindFilterLabel(filter, gt)}
                </Button>
              ))}
              <Button
                size="xs"
                variant={challengedOnly ? "destructive" : "outline"}
                onClick={() => setChallengedOnly((current) => !current)}
              >
                {gt`Corrected / Challenged only`}
              </Button>
            </div>
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <Switch
                checked={crossProject}
                onCheckedChange={(checked) => setCrossProject(checked)}
              />
              {gt`Include allowed projects`}
            </label>
          </div>

          {memoryData !== null && memoryData.topTopics.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-muted-foreground">{gt`Top topics`}</span>
              <div className="flex flex-wrap gap-1.5">
                {memoryData.topTopics.map((topic) => {
                  const selected =
                    activeTopic !== null && activeTopic.toLowerCase() === topic.label.toLowerCase();
                  return (
                    <Button
                      key={topic.topicId}
                      size="xs"
                      variant={selected ? "default" : "outline"}
                      onClick={() => toggleTopic(topic.label)}
                    >
                      {topic.label} ({topic.linkedCount.toLocaleString()})
                    </Button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {activeTopic !== null ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-ring/40 bg-accent/20 px-3 py-2 text-xs">
              <span>
                {gt`Topic filter`}: <strong className="text-foreground">{activeTopic}</strong>
              </span>
              <Button size="xs" variant="ghost" onClick={() => setActiveTopic(null)}>
                {gt`Clear topic`}
              </Button>
            </div>
          ) : null}

          {memoryQuery.error !== null ? (
            <p className="text-sm text-destructive">{memoryQuery.error}</p>
          ) : memoryData === null && visibleItems.length === 0 ? (
            memoryQuery.isPending ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Spinner size="sm" />
                {gt`Loading knowledge base…`}
              </div>
            ) : null
          ) : visibleItems.length === 0 ? (
            <div className="flex flex-col gap-2 rounded-lg border border-dashed border-border/70 p-4 text-sm text-muted-foreground">
              <p>
                {memoryData?.mode === "search"
                  ? gt`No matching memory nodes were found for this query.`
                  : kindFilter === "curated" && activeTopic === null
                    ? gt`No curated notes, plans, or corrections yet. Start batch tracking above or switch to All to inspect raw messages.`
                    : gt`No stored memory nodes match the current filters yet.`}
              </p>
              {memoryData?.mode === "browse" && kindFilter === "curated" && activeTopic === null ? (
                <div>
                  <Button size="xs" variant="outline" onClick={() => setKindFilter("all")}>
                    {gt`Show all nodes`}
                  </Button>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {visibleItems.map((item) => {
                const selected = selectedNodeId === item.nodeId;
                return (
                  <div
                    key={`${item.projectId}-${item.nodeId}`}
                    className={
                      selected
                        ? "flex flex-col gap-2 rounded-lg border border-ring bg-accent/30 p-3"
                        : "flex flex-col gap-2 rounded-lg border border-border/70 bg-background/50 p-3"
                    }
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="outline" size="sm">
                          {nodeKindLabel(item.kind, gt)}
                        </Badge>
                        {item.fromOtherProject ? (
                          <Badge variant="info" size="sm">
                            {item.projectName}
                          </Badge>
                        ) : null}
                        {item.supersededBy.length > 0 ? (
                          <Badge variant="error" size="sm">
                            {gt`Corrected`} ({item.supersededBy.length})
                          </Badge>
                        ) : null}
                        {item.unconfirmedChallenges.length > 0 ? (
                          <Badge variant="warning" size="sm">
                            {gt`Unconfirmed challenge`} ({item.unconfirmedChallenges.length})
                          </Badge>
                        ) : null}
                        {item.sessionTitle ? (
                          <span className="text-xs text-muted-foreground">{item.sessionTitle}</span>
                        ) : null}
                      </div>
                      <Button
                        size="xs"
                        variant={selected ? "default" : "outline"}
                        onClick={() => setSelectedNodeId(item.nodeId)}
                      >
                        {gt`Inspect evidence & trace`}
                      </Button>
                    </div>
                    <SnippetText item={item} />
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span>{formatDateTimeTimestamp(item.createdAt, timestampFormat)}</span>
                      <span className="font-mono">{item.nodeId}</span>
                      {item.topics.map((topic) => (
                        <Button
                          key={topic}
                          size="xs"
                          variant={
                            activeTopic !== null &&
                            activeTopic.toLowerCase() === topic.toLowerCase()
                              ? "default"
                              : "secondary"
                          }
                          onClick={() => toggleTopic(topic)}
                        >
                          {topic}
                        </Button>
                      ))}
                    </div>
                  </div>
                );
              })}

              {(memoryData !== null && memoryData.hasMore && memoryData.nextBeforeSeq !== null) ||
              (memoryData === null && memoryQuery.isPending && visibleItems.length > 0) ? (
                <div className="flex justify-center pt-1">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={memoryQuery.isPending || memoryData === null}
                    onClick={() => {
                      if (memoryData === null || memoryData.nextBeforeSeq === null) return;
                      setPageState({
                        key: currentKey,
                        cursor: memoryData.nextBeforeSeq,
                        accumulated: visibleItems,
                      });
                    }}
                  >
                    {memoryQuery.isPending ? <Spinner size="sm" /> : null}
                    {gt`Load more`}
                  </Button>
                </div>
              ) : null}
            </div>
          )}
        </div>
      </SettingsSection>

      <ContextAgentEvidenceSheet
        target={props.target}
        nodeId={selectedNodeId}
        crossProject={crossProject}
        onSelectNode={setSelectedNodeId}
      />
    </>
  );
}
