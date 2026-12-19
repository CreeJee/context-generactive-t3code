import {
  type ContextAgentMemoryEvidenceData,
  ContextAgentMemoryEvidenceResult,
  type ContextAgentMemoryKindFilter,
  type ContextAgentMemoryNodeKind,
  ContextAgentProjectMemoryResult,
  type ContextAgentMemorySearchItem,
  type EnvironmentId,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ArrowLeftIcon,
  CheckIcon,
  CopyIcon,
  RefreshCwIcon,
  SearchIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useClientSettings } from "../../hooks/useSettings";
import { contextAgentSettingsEnvironment } from "../../state/contextAgentSettings";
import { useEnvironmentQuery } from "../../state/query";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { SettingsSection } from "./settingsLayout";

type Translate = ReturnType<typeof useGT>;

const isAvailableMemory = ContextAgentProjectMemoryResult.guards.Available;
const isUnsupportedMemory = ContextAgentProjectMemoryResult.guards.Unsupported;
const isUnsupportedEvidence = ContextAgentMemoryEvidenceResult.guards.Unsupported;
const isNotFoundEvidence = ContextAgentMemoryEvidenceResult.guards.NotFound;

const KIND_FILTERS: ReadonlyArray<ContextAgentMemoryKindFilter> = [
  "all",
  "topic",
  "note",
  "statement",
  "plan",
  "observation",
];

function kindFilterLabel(filter: ContextAgentMemoryKindFilter, gt: Translate): string {
  const labels: Record<ContextAgentMemoryKindFilter, string> = {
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
 * Project Knowledge Base browser: semantic/lexical search, empty-query browse over meaningful
 * nodes, correction/retraction filtering, and the Evidence & Provenance Inspector.
 */
export function ContextAgentMemoryBrowser(props: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly projectId: string;
  readonly selectedNodeId: string | null;
  readonly onSelectNode: (nodeId: string | null) => void;
  readonly backToWiki?: (() => void) | undefined;
}) {
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const [draftQuery, setDraftQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<ContextAgentMemoryKindFilter>("all");
  const [crossProject, setCrossProject] = useState(false);
  const [challengedOnly, setChallengedOnly] = useState(false);
  const [offsetByNode, setOffsetByNode] = useState<Readonly<Record<string, number>>>({});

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
        crossProject,
        challengedOnly,
        limit: 40,
      },
    }),
  );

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

  const inspectorBody: ReactNode = (() => {
    if (props.selectedNodeId === null) {
      return (
        <p className="rounded-lg border border-dashed border-border/70 p-4 text-sm text-muted-foreground">
          {gt`Select any memory node or follow a provenance link from the LLM Wiki to inspect its exact verbatim text, recorded corrections, and causal trace.`}
        </p>
      );
    }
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
      <div className="flex flex-col gap-3 rounded-lg border border-border/70 bg-background/60 p-4">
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
            <span className="font-mono text-xs text-muted-foreground">{detail.nodeId}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <CopySnippetButton text={detail.text} label={gt`Copy text`} />
            <Button size="xs" variant="ghost" onClick={() => props.onSelectNode(null)}>
              {gt`Close`}
            </Button>
          </div>
        </div>

        <p className="text-xs text-muted-foreground">
          {gt`Recorded`}: {formatDateTimeTimestamp(detail.createdAt, timestampFormat)} ·{" "}
          {gt`Characters`}: {detail.offset}–{detail.endOffset} / {detail.totalChars}
        </p>

        <pre className="max-h-80 overflow-auto rounded-md border border-border/60 bg-muted/30 p-3 font-mono text-xs/relaxed whitespace-pre-wrap text-foreground">
          {detail.text}
        </pre>

        <div className="flex items-center gap-2">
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
          <Button size="sm" variant="ghost" onClick={memoryQuery.refresh}>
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

        {inspectorBody}

        {memoryQuery.error !== null ? (
          <p className="text-sm text-destructive">{memoryQuery.error}</p>
        ) : memoryData === null ? (
          memoryQuery.isPending ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner size="sm" />
              {gt`Loading knowledge base…`}
            </div>
          ) : null
        ) : memoryData.items.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border/70 p-4 text-sm text-muted-foreground">
            {memoryData.mode === "search"
              ? gt`No matching memory nodes were found for this query.`
              : gt`No stored memory nodes match the current filters yet.`}
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {memoryData.items.map((item) => {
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
                      <Badge key={topic} variant="secondary" size="sm">
                        {topic}
                      </Badge>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </SettingsSection>
  );
}
