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
import { useGT, useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  BookOpenIcon,
  CheckIcon,
  CopyIcon,
  LibraryIcon,
  PlayIcon,
  RefreshCwIcon,
  SearchIcon,
  SquareIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useClientSettings } from "../../hooks/useSettings";
import { contextAgentSettingsEnvironment } from "../../state/contextAgentSettings";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Sheet, SheetDescription, SheetHeader, SheetPopup, SheetTitle } from "../ui/sheet";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { toastCommandFailure } from "./contextAgentSettingsControls";
import { SettingsSection } from "./settingsLayout";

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

function assessmentPresentation(
  assessment: ContextAgentMemoryEvidenceData["assessment"],
  gt: Translate,
): { readonly label: string; readonly variant: "success" | "warning" | "error" | "secondary" } {
  const map: Record<
    ContextAgentMemoryEvidenceData["assessment"],
    { readonly label: string; readonly variant: "success" | "warning" | "error" | "secondary" }
  > = {
    no_recorded_change: { label: gt`No recorded change`, variant: "success" },
    recorded_change: { label: gt`Corrected or retracted`, variant: "error" },
    context_changed: { label: gt`Ancestor context changed`, variant: "warning" },
    unresolved: { label: gt`Unconfirmed challenge pending`, variant: "warning" },
    untraced: { label: gt`No provenance trace`, variant: "secondary" },
  };
  return map[assessment];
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
    Failed: ({ failure, processed }) =>
      `${jobFailureText(failure, gt)} (${processed.toLocaleString()})`,
    Stopped: ({ processed }) =>
      gt`Stopped after processing ${{ processed: processed.toLocaleString() }} statements.`,
  });
}

function WikiCompileStatus({ state }: { readonly state: ContextAgentWikiCompileState }) {
  const gt = useGT();
  return ContextAgentWikiCompileState.match(state, {
    Idle: () =>
      gt`Distills non-superseded notes, plans, corrections, and top topic clusters into Base LLM Wiki entries.`,
    Running: ({ phase, clustersDone, clustersTotal, entriesPrepared }) => (
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-foreground">
          <span>
            {phase === "gathering"
              ? gt`Gathering non-superseded evidence clusters…`
              : phase === "saving_proposal"
                ? gt`Saving ${{ count: entriesPrepared.toLocaleString() }} entries as a proposal…`
                : gt`Distilling clusters: ${{ done: clustersDone.toLocaleString() }} / ${{ total: clustersTotal.toLocaleString() }}`}
          </span>
          <span className="text-muted-foreground">
            {gt`${{ count: entriesPrepared.toLocaleString() }} entries prepared`}
          </span>
        </div>
        {phase === "proposing" && clustersTotal > 0 ? (
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full bg-primary transition-[width]"
              style={{ width: `${progressPercent(clustersDone, clustersTotal)}%` }}
            />
          </div>
        ) : null}
      </div>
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
      return addedEntries === 0
        ? gt`Finished scanning ${{ clusters: clustersProcessed.toLocaleString() }} clusters; nothing new to propose (${{ skipped: skippedEntries.toLocaleString() }} skipped).`
        : gt`Proposed +${{ pages: added.domainPages }} pages, +${{ rules: added.domainRules }} rules, +${{ knowledge: added.knowledgeArticles }} knowledge, +${{ adrs: added.adrs }} ADRs, +${{ glossary: added.glossaryTerms }} glossary from ${{ clusters: clustersProcessed.toLocaleString() }} clusters (${{ skipped: skippedEntries.toLocaleString() }} skipped). They join the wiki once you approve them.`;
    },
    Failed: ({ failure }) => jobFailureText(failure, gt),
    Stopped: () => gt`LLM Wiki compilation was stopped before it proposed anything.`,
  });
}

function CopySnippetButton({ text, label }: { readonly text: string; readonly label: string }) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  return (
    <Button size="xs" variant="outline" onClick={() => copyToClipboard(text, undefined)}>
      {isCopied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
      {isCopied ? gt`Copied` : label}
    </Button>
  );
}

/**
 * Project Knowledge Base browser: batch provenance tracking, LLM Wiki compilation, curated-first
 * 60k-node browsing, interactive topic drill-down, cursor pagination, and a slide-over Evidence &
 * Provenance Inspector sheet.
 */
export function ContextAgentMemoryBrowser(props: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly projectId: string;
  readonly selectedNodeId: string | null;
  readonly onSelectNode: (nodeId: string | null) => void;
  readonly backToWiki?: (() => void) | undefined;
  readonly onOpenWiki?: (() => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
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

  const sendJobCommand = async (
    kind: "tracking" | "wiki",
    command: ContextAgentProjectKnowledgeJobCommand,
    failureTitle: string,
  ) => {
    setJobPending(kind);
    const result = await runJob({
      environmentId: props.environmentId,
      input: {
        instanceId: props.instanceId,
        projectId: props.projectId,
        command,
      },
    });
    setJobPending(null);
    toastCommandFailure(result, failureTitle, m);
    jobsQuery.refresh();
    memoryQuery.refresh();
  };

  const toggleTopic = (label: string) => {
    setActiveTopic((current) =>
      current !== null && current.toLowerCase() === label.toLowerCase() ? null : label,
    );
  };

  const inspectorBody: ReactNode = (() => {
    if (props.selectedNodeId === null) return null;
    if (evidenceQuery.error !== null) {
      return (
        <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
          {evidenceQuery.error}
        </div>
      );
    }
    if (evidenceQuery.data === null) {
      return (
        <div className="flex items-center gap-2 rounded-lg border border-border/70 p-4 text-sm text-muted-foreground">
          <Spinner size="sm" />
          {gt`Loading original evidence and provenance trace…`}
        </div>
      );
    }
    if (isUnsupportedEvidence(evidenceQuery.data)) {
      return (
        <p className="rounded-lg border border-border/70 p-4 text-sm text-muted-foreground">
          {gt`Update and restart the context-agent app to inspect original evidence and traces.`}
        </p>
      );
    }
    if (isNotFoundEvidence(evidenceQuery.data)) {
      return (
        <p className="rounded-lg border border-border/70 p-4 text-sm text-muted-foreground">
          {gt`This memory node was not found or is outside the selected project recall scope.`}
        </p>
      );
    }
    const detail = evidenceQuery.data.detail;
    const assessment = assessmentPresentation(detail.assessment, gt);
    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {props.backToWiki ? (
              <Button size="xs" variant="outline" onClick={props.backToWiki}>
                <ArrowLeftIcon aria-hidden />
                {gt`Back to Wiki`}
              </Button>
            ) : null}
            <Badge variant="outline" size="sm">
              {nodeKindLabel(detail.kind, gt)}
            </Badge>
            <Badge variant={assessment.variant} size="sm">
              {assessment.label}
            </Badge>
          </div>
          <CopySnippetButton text={detail.text} label={gt`Copy text`} />
        </div>

        <p className="font-mono text-xs text-muted-foreground">{detail.nodeId}</p>
        <p className="text-xs text-muted-foreground">
          {gt`Recorded`}: {formatDateTimeTimestamp(detail.createdAt, timestampFormat)} ·{" "}
          {gt`Characters`}: {detail.offset}–{detail.endOffset} / {detail.totalChars}
        </p>

        <pre className="max-h-80 overflow-auto rounded-md border border-border/60 bg-muted/30 p-3 font-mono text-xs/relaxed whitespace-pre-wrap text-foreground">
          {detail.text}
        </pre>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="xs"
            variant="outline"
            disabled={detail.offset <= 0 || evidenceQuery.isPending}
            onClick={() => setNodeOffset(detail.nodeId, Math.max(0, detail.offset - 4_000))}
          >
            {gt`Previous page`}
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={!detail.hasMore || detail.nextOffset === null || evidenceQuery.isPending}
            onClick={() => {
              if (detail.nextOffset !== null) setNodeOffset(detail.nodeId, detail.nextOffset);
            }}
          >
            {gt`Next page`}
          </Button>
          {detail.provenanceScopeLimited ? (
            <span className="text-xs text-muted-foreground">
              {gt`Some provenance nodes are outside the current recall scope.`}
            </span>
          ) : null}
        </div>

        {detail.trace.challengedBy.length > 0 ? (
          <div className="flex flex-col gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3">
            <p className="flex items-center gap-1.5 text-xs font-medium text-destructive">
              <TriangleAlertIcon className="size-3.5" aria-hidden />
              {gt`Recorded corrections & retractions`} ({detail.trace.challengedBy.length})
            </p>
            {detail.trace.challengedBy.map((entry) => (
              <div
                key={`${entry.id}-${entry.target}-${entry.relation}`}
                className="flex flex-col gap-1 rounded-md border border-border/60 bg-background/80 p-2 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="error" size="sm">
                      {entry.relation === "retracts" ? gt`Retracts` : gt`Corrects`}
                    </Badge>
                    <span className="font-mono text-muted-foreground">{entry.id}</span>
                  </div>
                  <Button size="xs" variant="outline" onClick={() => props.onSelectNode(entry.id)}>
                    {gt`Jump to correcting statement`}
                  </Button>
                </div>
                {entry.reason ? (
                  <p className="text-muted-foreground">
                    {gt`Reason`}: {entry.reason}
                  </p>
                ) : null}
                <p className="whitespace-pre-wrap text-foreground/90">{entry.snippet}</p>
              </div>
            ))}
          </div>
        ) : null}

        {detail.trace.unconfirmed.length > 0 ? (
          <div className="flex flex-col gap-2 rounded-md border border-warning/40 bg-warning/5 p-3">
            <p className="text-xs font-medium text-warning-foreground">
              {gt`Unconfirmed possible changes`} ({detail.trace.unconfirmed.length})
            </p>
            {detail.trace.unconfirmed.map((entry) => (
              <div
                key={`${entry.id}-${entry.target}-${entry.possibleRelation}`}
                className="flex flex-col gap-1 rounded-md border border-border/60 bg-background/80 p-2 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="warning" size="sm">
                      {entry.possibleRelation === "retracts" ? gt`May retract` : gt`May correct`}
                    </Badge>
                    <span className="font-mono text-muted-foreground">{entry.id}</span>
                  </div>
                  <Button size="xs" variant="outline" onClick={() => props.onSelectNode(entry.id)}>
                    {gt`Inspect node`}
                  </Button>
                </div>
                <p className="text-muted-foreground">
                  {gt`Reason`}: {entry.reason}
                </p>
                <p className="whitespace-pre-wrap text-foreground/90">{entry.snippet}</p>
              </div>
            ))}
          </div>
        ) : null}

        {detail.trace.chain.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <p className="text-xs font-medium text-muted-foreground">{gt`Causal provenance chain`}</p>
            <div className="flex flex-col gap-1.5">
              {detail.trace.chain.map((step, index) => (
                <button
                  key={step.id}
                  type="button"
                  onClick={() => props.onSelectNode(step.id)}
                  className="flex flex-col gap-0.5 rounded-md border border-border/60 bg-background/60 p-2 text-left text-xs transition-colors hover:bg-accent/50"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="secondary" size="sm">
                      {index === 0 ? gt`Selected` : `${index}`}
                    </Badge>
                    <Badge variant="outline" size="sm">
                      {nodeKindLabel(step.kind, gt)}
                    </Badge>
                    <span className="font-mono text-muted-foreground">{step.id}</span>
                  </div>
                  <p className="line-clamp-2 text-foreground/85">{step.snippet}</p>
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    );
  })();

  return (
    <>
      <SettingsSection title={gt`Knowledge batch jobs`}>
        <div className="flex flex-col gap-3">
          {jobsUnsupported ? (
            <p className="rounded-lg border border-border/70 p-3 text-xs text-muted-foreground">
              {gt`Update and restart the context-agent app to run provenance batch tracking and LLM Wiki compilation.`}
            </p>
          ) : jobsQuery.error !== null ? (
            <p className="text-xs text-destructive">{jobsQuery.error}</p>
          ) : jobsData === null ? (
            jobsQuery.isPending ? (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Spinner size="sm" />
                {gt`Loading batch job status…`}
              </div>
            ) : null
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              <div className="flex flex-col gap-2.5 rounded-lg border border-border/70 bg-background/60 p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-col gap-0.5">
                    <span className="text-sm font-medium text-foreground">
                      {gt`Provenance batch tracking`}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {gt`Tracks topics and corrections across large node backlogs.`}
                    </span>
                  </div>
                  {trackingRunning ? (
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={jobPending !== null}
                      onClick={() =>
                        void sendJobCommand(
                          "tracking",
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
                      size="xs"
                      variant="outline"
                      disabled={jobPending !== null}
                      onClick={() =>
                        void sendJobCommand(
                          "tracking",
                          ProjectKnowledgeJobCommand.cases.StartTracking.make({
                            retryFailed: true,
                          }),
                          gt`Could not start batch tracking`,
                        )
                      }
                    >
                      <PlayIcon aria-hidden />
                      {gt`Start tracking`}
                    </Button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5 text-xs">
                  <Badge variant="secondary" size="sm">
                    {gt`Tracked`}: {jobsData.coverage.trackedStatements.toLocaleString()} /{" "}
                    {jobsData.coverage.eligibleStatements.toLocaleString()}
                  </Badge>
                  {jobsData.coverage.unqueuedStatements > 0 ? (
                    <Badge variant="outline" size="sm">
                      {gt`Unqueued`}: {jobsData.coverage.unqueuedStatements.toLocaleString()}
                    </Badge>
                  ) : null}
                  {jobsData.coverage.pendingStatements > 0 ? (
                    <Badge variant="outline" size="sm">
                      {gt`Pending`}: {jobsData.coverage.pendingStatements.toLocaleString()}
                    </Badge>
                  ) : null}
                  {jobsData.coverage.failedStatements > 0 ? (
                    <Badge variant="warning" size="sm">
                      {gt`Failed`}: {jobsData.coverage.failedStatements.toLocaleString()}
                    </Badge>
                  ) : null}
                  {jobsData.coverage.unembeddedNodes > 0 ? (
                    <Badge variant="outline" size="sm">
                      {gt`Unembedded`}: {jobsData.coverage.unembeddedNodes.toLocaleString()}
                    </Badge>
                  ) : null}
                </div>
                <div className="text-xs text-muted-foreground" role="status">
                  <TrackingStatus jobsData={jobsData} />
                </div>
              </div>

              <div className="flex flex-col gap-2.5 rounded-lg border border-border/70 bg-background/60 p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-col gap-0.5">
                    <span className="text-sm font-medium text-foreground">
                      {gt`Compile into LLM Wiki`}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {gt`Extracts pure domain rules, knowledge, ADRs, and glossary terms.`}
                    </span>
                  </div>
                  {wikiRunning ? (
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={jobPending !== null}
                      onClick={() =>
                        void sendJobCommand(
                          "wiki",
                          ProjectKnowledgeJobCommand.cases.StopWiki.make({}),
                          gt`Could not stop LLM Wiki compilation`,
                        )
                      }
                    >
                      <SquareIcon aria-hidden />
                      {gt`Stop`}
                    </Button>
                  ) : (
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={jobPending !== null}
                      onClick={() =>
                        void sendJobCommand(
                          "wiki",
                          ProjectKnowledgeJobCommand.cases.StartWiki.make({}),
                          gt`Could not start LLM Wiki compilation`,
                        )
                      }
                    >
                      <LibraryIcon aria-hidden />
                      {gt`Compile wiki`}
                    </Button>
                  )}
                </div>
                <div className="text-xs text-muted-foreground" role="status">
                  <WikiCompileStatus state={jobsData.wikiCompilation} />
                </div>
                {jobsData.pendingWikiProposals.map((proposal) => (
                  <div
                    key={proposal.proposalId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/70 bg-muted/40 px-2.5 py-2"
                  >
                    <span className="text-xs text-foreground">
                      {gt`Proposed wiki entries waiting for your approval: ${{ count: proposal.entryCount.toLocaleString() }}`}
                    </span>
                    <div className="flex gap-1.5">
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={jobPending !== null || wikiRunning}
                        onClick={() =>
                          void sendJobCommand(
                            "wiki",
                            ProjectKnowledgeJobCommand.cases.DiscardWikiProposal.make({
                              proposalId: proposal.proposalId,
                            }),
                            gt`Could not discard the proposed wiki entries`,
                          )
                        }
                      >
                        {gt({ context: "verb, throws away proposed wiki entries" })`Discard`}
                      </Button>
                      <Button
                        size="xs"
                        disabled={jobPending !== null || wikiRunning}
                        onClick={() =>
                          void sendJobCommand(
                            "wiki",
                            ProjectKnowledgeJobCommand.cases.ApproveWikiProposal.make({
                              proposalId: proposal.proposalId,
                            }),
                            gt`Could not approve the proposed wiki entries`,
                          )
                        }
                      >
                        {gt({ context: "verb, adds proposed wiki entries to the wiki" })`Approve`}
                      </Button>
                    </div>
                  </div>
                ))}
                {props.onOpenWiki ? (
                  <div>
                    <Button size="xs" variant="ghost" onClick={props.onOpenWiki}>
                      <BookOpenIcon aria-hidden />
                      {gt`Open LLM Wiki`}
                    </Button>
                  </div>
                ) : null}
              </div>
            </div>
          )}
        </div>
      </SettingsSection>

      <SettingsSection title={gt`Knowledge base & memory search`}>
        <div className="flex flex-col gap-3">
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
                jobsQuery.refresh();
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
                    ? gt`No curated notes, plans, or corrections yet. Start batch tracking above or switch to All to inspect raw turns.`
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
                const selected = props.selectedNodeId === item.nodeId;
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
                        onClick={() => props.onSelectNode(item.nodeId)}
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

      <Sheet
        open={props.selectedNodeId !== null}
        onOpenChange={(open) => {
          if (!open) props.onSelectNode(null);
        }}
      >
        <SheetPopup side="right">
          <SheetHeader>
            <SheetTitle>{gt`Evidence & provenance trace`}</SheetTitle>
            <SheetDescription>
              {gt`Inspect verbatim source text, recorded corrections, and the causal provenance chain.`}
            </SheetDescription>
          </SheetHeader>
          <div className="flex-1 overflow-y-auto px-6 pb-6">{inspectorBody}</div>
        </SheetPopup>
      </Sheet>
    </>
  );
}
