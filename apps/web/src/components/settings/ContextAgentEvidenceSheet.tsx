import {
  MEMORY_ASSESSMENT_LABELS,
  MEMORY_NODE_KIND_LABELS,
} from "@t3tools/client-runtime/context-agent-memory";
import {
  type ContextAgentMemoryEvidenceData,
  ContextAgentMemoryEvidenceResult,
} from "@t3tools/contracts/contextAgentSettings";
import { useGT, useMessages } from "gt-react";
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

const isUnsupportedEvidence = ContextAgentMemoryEvidenceResult.guards.Unsupported;
const isNotFoundEvidence = ContextAgentMemoryEvidenceResult.guards.NotFound;

const ASSESSMENT_VARIANTS = {
  no_recorded_change: "success",
  recorded_change: "error",
  context_changed: "warning",
  unresolved: "warning",
  untraced: "secondary",
} as const satisfies Record<ContextAgentMemoryEvidenceData["assessment"], string>;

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
  readonly memoryEntryId: string | null;
  readonly crossProject: boolean;
  readonly onSelectEntry: (memoryEntryId: string | null) => void;
}) {
  const gt = useGT();
  return (
    <Sheet
      open={props.memoryEntryId !== null}
      onOpenChange={(open) => {
        if (!open) props.onSelectEntry(null);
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
          {props.memoryEntryId === null ? null : (
            <Evidence
              target={props.target}
              memoryEntryId={props.memoryEntryId}
              crossProject={props.crossProject}
              onSelectEntry={props.onSelectEntry}
            />
          )}
        </div>
      </SheetPopup>
    </Sheet>
  );
}

function Evidence(props: {
  readonly target: ContextAgentProjectTarget;
  readonly memoryEntryId: string;
  readonly crossProject: boolean;
  readonly onSelectEntry: (memoryEntryId: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { memoryEntryId, crossProject, onSelectEntry } = props;
  const { environmentId, instanceId, projectId } = props.target;
  const [offsetByEntry, setOffsetByEntry] = useState<Readonly<Record<string, number>>>({});
  const evidenceQuery = useEnvironmentQuery(
    contextAgentSettingsEnvironment.memoryEvidence({
      environmentId,
      input: {
        instanceId,
        projectId,
        memoryEntryId,
        offset: offsetByEntry[memoryEntryId] ?? 0,
        crossProject,
      },
    }),
  );
  const setEntryOffset = (id: string, nextOffset: number) => {
    setOffsetByEntry((current) => ({ ...current, [id]: Math.max(0, nextOffset) }));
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
        {gt`Update and restart the context-agent engine to inspect original evidence and traces.`}
      </p>
    );
  }
  if (isNotFoundEvidence(evidenceQuery.data)) {
    return (
      <p className="rounded-lg border border-border/70 p-4 text-sm text-muted-foreground">
        {gt`This memory entry was not found or is outside the selected search scope.`}
      </p>
    );
  }
  const detail = evidenceQuery.data.detail;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" size="sm">
            {m(MEMORY_NODE_KIND_LABELS[detail.kind])}
          </Badge>
          <Badge variant={ASSESSMENT_VARIANTS[detail.assessment]} size="sm">
            {m(MEMORY_ASSESSMENT_LABELS[detail.assessment])}
          </Badge>
        </div>
        <CopySnippetButton text={detail.text} label={gt`Copy text`} />
      </div>

      <p className="font-mono text-xs text-muted-foreground">{detail.memoryEntryId}</p>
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
          onClick={() => setEntryOffset(detail.memoryEntryId, Math.max(0, detail.offset - 4_000))}
        >
          {gt`Previous page`}
        </Button>
        <Button
          size="xs"
          variant="outline"
          disabled={!detail.hasMore || detail.nextOffset === null || evidenceQuery.isPending}
          onClick={() => {
            if (detail.nextOffset !== null) setEntryOffset(detail.memoryEntryId, detail.nextOffset);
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
                <Button size="xs" variant="outline" onClick={() => onSelectEntry(entry.id)}>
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
                <Button size="xs" variant="outline" onClick={() => onSelectEntry(entry.id)}>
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
                onClick={() => onSelectEntry(step.id)}
                className="flex flex-col gap-0.5 rounded-md border border-border/60 bg-background/60 p-2 text-left text-xs transition-colors hover:bg-accent/50"
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="secondary" size="sm">
                    {index === 0 ? gt`Selected` : `${index}`}
                  </Badge>
                  <Badge variant="outline" size="sm">
                    {m(MEMORY_NODE_KIND_LABELS[step.kind])}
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
