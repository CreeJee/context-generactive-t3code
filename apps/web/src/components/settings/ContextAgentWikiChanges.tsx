import {
  type PendingWikiChange,
  isWikiProposal,
  pendingWikiChangeLabel,
  wikiChangeTitle,
  wikiDraftingLabel,
  wikiConflictKey,
  wikiHistory,
  wikiHistoryText,
} from "@t3tools/client-runtime/context-agent-wiki";
import {
  ContextAgentProjectMemoryBatchCommand,
  type ContextAgentProjectWikiData,
  ContextAgentProjectWikiResult,
  ContextAgentWikiDraftingState,
} from "@t3tools/contracts/contextAgentSettings";
import { useGT, useMessages } from "gt-react";
import { LibraryIcon, SquareIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { contextAgentSettingsEnvironment } from "../../state/contextAgentSettings";
import { useEnvironmentQuery } from "../../state/query";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import type { ContextAgentProjectTarget, useMemoryBatches } from "./contextAgentMemoryBatches";
import { SettingsRow, SettingsSection } from "./settingsLayout";

type MemoryBatches = ReturnType<typeof useMemoryBatches>;

const isAvailableWiki = ContextAgentProjectWikiResult.guards.Available;
const isDraftingWiki = ContextAgentWikiDraftingState.guards.Running;

/** Looks through the project's memory for entries to propose to the wiki. */
export function WikiDraftingRow({ memoryBatches }: { readonly memoryBatches: MemoryBatches }) {
  const gt = useGT();
  const m = useMessages();
  const { jobs, pending, run } = memoryBatches;
  if (jobs === null) return null;
  const running = isDraftingWiki(jobs.wikiDrafting);
  return (
    <SettingsRow
      title={gt`Memory Batch Wiki Drafting`}
      description={<span role="status">{m(wikiDraftingLabel(jobs.wikiDrafting))}</span>}
      control={
        running ? (
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() =>
              void run(
                ContextAgentProjectMemoryBatchCommand.cases.StopWiki.make({}),
                gt`Could not stop looking for wiki entries`,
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
            disabled={pending}
            onClick={() =>
              void run(
                ContextAgentProjectMemoryBatchCommand.cases.StartWiki.make({}),
                gt`Could not start looking for wiki entries`,
              )
            }
          >
            <LibraryIcon aria-hidden />
            {gt`Find entries`}
          </Button>
        )
      }
    />
  );
}

/** Changes that are not in the wiki yet, each with what it would change. */
export function PendingWikiChanges(props: {
  readonly target: ContextAgentProjectTarget;
  readonly changes: ReadonlyArray<PendingWikiChange>;
  readonly memoryBatches: MemoryBatches;
}) {
  const gt = useGT();
  const m = useMessages();
  const [reviewedId, setReviewedId] = useState<string | null>(null);
  const { jobs, pending, run } = props.memoryBatches;
  const locked = pending || (jobs !== null && isDraftingWiki(jobs.wikiDrafting));
  return props.changes.map((change) => {
    const reviewing = reviewedId === change.id;
    const proposal = isWikiProposal(change);
    return (
      <div
        key={change.id}
        className="flex flex-col gap-2.5 rounded-lg border border-border/70 bg-muted/40 p-3 text-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="min-w-0 text-foreground">{m(pendingWikiChangeLabel(change))}</span>
          <div className="flex gap-1.5">
            {proposal ? (
              <Button
                size="xs"
                variant="outline"
                disabled={locked}
                onClick={() =>
                  void run(
                    ContextAgentProjectMemoryBatchCommand.cases.DiscardWikiProposal.make({
                      proposalId: change.id,
                    }),
                    gt`Could not discard the proposed wiki entries`,
                  )
                }
              >
                {gt({ context: "verb, throws away proposed wiki entries" })`Discard`}
              </Button>
            ) : null}
            <Button
              size="xs"
              variant={reviewing || !proposal ? "outline" : "default"}
              aria-expanded={reviewing}
              onClick={() => setReviewedId(reviewing ? null : change.id)}
            >
              {reviewing ? gt`Close` : gt({ context: "verb, shows what would change" })`Review`}
            </Button>
          </div>
        </div>
        {reviewing ? (
          <WikiChangeSummary target={props.target} changeId={change.id}>
            {proposal ? (
              <Button
                size="xs"
                className="self-end"
                disabled={locked}
                onClick={() =>
                  void run(
                    ContextAgentProjectMemoryBatchCommand.cases.ApproveWikiProposal.make({
                      proposalId: change.id,
                    }),
                    gt`Could not approve the proposed wiki entries`,
                  )
                }
              >
                {gt({ context: "verb, adds proposed wiki entries to the wiki" })`Approve`}
              </Button>
            ) : null}
          </WikiChangeSummary>
        ) : null}
      </div>
    );
  });
}

function WikiChangeSummary(props: {
  readonly target: ContextAgentProjectTarget;
  readonly changeId: string;
  readonly history?: boolean;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { environmentId, instanceId, projectId } = props.target;
  const query = useEnvironmentQuery(
    contextAgentSettingsEnvironment.projectWiki({
      environmentId,
      input: { instanceId, projectId, goalInstanceId: props.changeId },
    }),
  );
  if (query.error !== null) return <p className="text-destructive">{query.error}</p>;
  if (query.data === null) return <Spinner size="sm" />;
  if (!isAvailableWiki(query.data)) {
    return (
      <p className="text-muted-foreground">{gt`Update and restart the context-agent engine to see the project's wiki.`}</p>
    );
  }
  const { diffSummaryMarkdown, conflicts } = query.data.wiki;
  return (
    <>
      <pre className="max-h-96 overflow-auto rounded-md border border-border/60 bg-background/60 p-3 font-sans text-xs/relaxed whitespace-pre-wrap text-foreground">
        {props.history
          ? wikiHistoryText(query.data.wiki, m, (iso) =>
              formatDateTimeTimestamp(iso, timestampFormat),
            )
          : diffSummaryMarkdown.trim() || gt`Nothing changes.`}
      </pre>
      {!props.history && conflicts.length > 0 ? (
        <div className="flex flex-col gap-1 rounded-md border border-warning/40 bg-warning/5 p-2.5 text-warning-foreground">
          <p className="font-medium">{gt`Something else changed these too`}</p>
          {conflicts.map((conflict) => (
            <span key={wikiConflictKey(conflict)}>{conflict.key}</span>
          ))}
        </div>
      ) : null}
      {query.isPending ? null : props.children}
    </>
  );
}

const HISTORY_PREVIEW = 5;

/** What became part of the wiki, the latest first. */
export function WikiHistorySection({
  wiki,
  target,
}: {
  readonly wiki: ContextAgentProjectWikiData;
  readonly target: ContextAgentProjectTarget;
}) {
  const [selected, select] = useState<string | null>(null);
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const [expanded, setExpanded] = useState(false);
  const history = wikiHistory(wiki);
  if (history.length === 0) return null;
  return (
    <SettingsSection
      title={gt`Change history`}
      headerAction={
        history.length > HISTORY_PREVIEW ? (
          <Button size="xs" variant="ghost" onClick={() => setExpanded((shown) => !shown)}>
            {expanded ? gt`Show fewer` : gt`Show all`}
          </Button>
        ) : undefined
      }
    >
      {(expanded ? history : history.slice(0, HISTORY_PREVIEW)).map((change) => (
        <div key={change.goalInstanceId}>
          <SettingsRow
            title={wikiChangeTitle(change, m)}
            description={formatDateTimeTimestamp(change.openedAt, timestampFormat)}
            control={
              <div className="flex gap-2 items-center">
                <span className="text-xs text-muted-foreground">
                  {change.status === "discarded"
                    ? gt`Discarded draft`
                    : gt`Changed entries: ${{ count: change.entryCount.toLocaleString() }}`}
                </span>
                {change.origin === "goal" ? (
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() =>
                      select(selected === change.goalInstanceId ? null : change.goalInstanceId)
                    }
                  >
                    {selected === change.goalInstanceId ? gt`Close` : gt`View history`}
                  </Button>
                ) : null}
              </div>
            }
          />
          {selected === change.goalInstanceId ? (
            <WikiChangeSummary
              key={change.goalInstanceId}
              target={target}
              changeId={change.goalInstanceId}
              history
            />
          ) : null}
        </div>
      ))}
    </SettingsSection>
  );
}
