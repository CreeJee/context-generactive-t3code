import {
  type ContextAgentMemoryEvidenceData,
  ContextAgentMemoryEvidenceResult,
  type ContextAgentMemoryNodeKind,
} from "@t3tools/contracts/contextAgentSettings";
import { useGT } from "gt-react";
import { CheckIcon, CopyIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useClientSettings } from "../../hooks/useSettings";
import { contextAgentSettingsEnvironment } from "../../state/contextAgentSettings";
import { useEnvironmentQuery } from "../../state/query";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Sheet, SheetDescription, SheetHeader, SheetPopup, SheetTitle } from "../ui/sheet";
import { Spinner } from "../ui/spinner";
import type { ContextAgentProjectTarget } from "./contextAgentKnowledgeJobs";

type Translate = ReturnType<typeof useGT>;

const isUnsupportedEvidence = ContextAgentMemoryEvidenceResult.guards.Unsupported;
const isNotFoundEvidence = ContextAgentMemoryEvidenceResult.guards.NotFound;

export function nodeKindLabel(kind: ContextAgentMemoryNodeKind, gt: Translate): string {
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

/** The original text of one memory, what corrected it since, and what it came from. */
export function ContextAgentEvidenceSheet(props: {
  readonly target: ContextAgentProjectTarget;
  readonly nodeId: string | null;
  readonly crossProject: boolean;
  readonly onSelectNode: (nodeId: string | null) => void;
}) {
  const gt = useGT();
  return (
    <Sheet
      open={props.nodeId !== null}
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
        <div className="flex-1 overflow-y-auto px-6 pb-6">
          {props.nodeId === null ? null : (
            <Evidence
              target={props.target}
              nodeId={props.nodeId}
              crossProject={props.crossProject}
              onSelectNode={props.onSelectNode}
            />
          )}
        </div>
      </SheetPopup>
    </Sheet>
  );
}

function Evidence(props: {
  readonly target: ContextAgentProjectTarget;
  readonly nodeId: string;
  readonly crossProject: boolean;
  readonly onSelectNode: (nodeId: string) => void;
}) {
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { nodeId, crossProject, onSelectNode } = props;
  const { environmentId, instanceId, projectId } = props.target;
  const [offsetByNode, setOffsetByNode] = useState<Readonly<Record<string, number>>>({});
  const evidenceQuery = useEnvironmentQuery(
    contextAgentSettingsEnvironment.memoryEvidence({
      environmentId,
      input: { instanceId, projectId, nodeId, offset: offsetByNode[nodeId] ?? 0, crossProject },
    }),
  );
  const setNodeOffset = (id: string, nextOffset: number) => {
    setOffsetByNode((current) => ({ ...current, [id]: Math.max(0, nextOffset) }));
  };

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
                <Button size="xs" variant="outline" onClick={() => onSelectNode(entry.id)}>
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
                <Button size="xs" variant="outline" onClick={() => onSelectNode(entry.id)}>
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
                onClick={() => onSelectNode(step.id)}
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
}
