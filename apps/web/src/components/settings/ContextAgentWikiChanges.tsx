import {
  type PendingWikiChange,
  wikiChangeTitle,
  wikiConflictKey,
  wikiHistory,
} from "@t3tools/client-runtime/context-agent-wiki";
import {
  ContextAgentProjectKnowledgeJobCommand,
  type ContextAgentProjectWikiData,
  ContextAgentProjectWikiResult,
  ContextAgentWikiCompileState,
} from "@t3tools/contracts/contextAgentSettings";
import { useGT, useMessages } from "gt-react";
import { LibraryIcon, SquareIcon } from "lucide-react";
import { useState } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { contextAgentSettingsEnvironment } from "../../state/contextAgentSettings";
import { useEnvironmentQuery } from "../../state/query";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import {
  type ContextAgentProjectTarget,
  type useKnowledgeJobs,
  useKnowledgeJobFailureText,
} from "./contextAgentKnowledgeJobs";
import { SettingsRow, SettingsSection } from "./settingsLayout";

type KnowledgeJobs = ReturnType<typeof useKnowledgeJobs>;

const isAvailableWiki = ContextAgentProjectWikiResult.guards.Available;
const isRunningCompile = ContextAgentWikiCompileState.guards.Running;

/** Looks through the project's memory for entries to propose to the wiki. */
export function WikiCompileRow({ knowledgeJobs }: { readonly knowledgeJobs: KnowledgeJobs }) {
  const gt = useGT();
  const { jobs, pending, run } = knowledgeJobs;
  if (jobs === null) return null;
  const running = isRunningCompile(jobs.wikiCompilation);
  return (
    <SettingsRow
      title={gt`Propose entries from memory`}
      description={<WikiCompileStatus state={jobs.wikiCompilation} />}
      control={
        running ? (
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() =>
              void run(
                ContextAgentProjectKnowledgeJobCommand.cases.StopWiki.make({}),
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
                ContextAgentProjectKnowledgeJobCommand.cases.StartWiki.make({}),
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

function WikiCompileStatus({ state }: { readonly state: ContextAgentWikiCompileState }) {
  const gt = useGT();
  const failureText = useKnowledgeJobFailureText();
  return (
    <span role="status">
      {ContextAgentWikiCompileState.match(state, {
        Idle: () =>
          gt`Reads notes, plans and corrections, and proposes rules, decisions and vocabulary. Nothing joins the wiki until you approve it.`,
        Running: ({ clustersDone, clustersTotal, entriesPrepared }) =>
          gt`Reading memory: ${{ done: clustersDone.toLocaleString() }} / ${{ total: clustersTotal.toLocaleString() }} topics, ${{ count: entriesPrepared.toLocaleString() }} entries so far`,
        Completed: ({ added, clustersProcessed }) => {
          const proposed =
            added.domainPages +
            added.domainRules +
            added.knowledgeArticles +
            added.adrs +
            added.vocabularyTerms;
          return proposed === 0
            ? gt`Read ${{ total: clustersProcessed.toLocaleString() }} topics and found nothing new.`
            : gt`Read ${{ total: clustersProcessed.toLocaleString() }} topics and proposed ${{ count: proposed.toLocaleString() }} entries.`;
        },
        Failed: ({ failure }) => failureText(failure),
        Stopped: () => gt`Stopped before anything was proposed.`,
      })}
    </span>
  );
}

/** Changes that are not in the wiki yet, each with what it would change. */
export function PendingWikiChanges(props: {
  readonly target: ContextAgentProjectTarget;
  readonly changes: ReadonlyArray<PendingWikiChange>;
  readonly knowledgeJobs: KnowledgeJobs;
}) {
  const gt = useGT();
  const [reviewedId, setReviewedId] = useState<string | null>(null);
  const { jobs, pending, run } = props.knowledgeJobs;
  const locked = pending || (jobs !== null && isRunningCompile(jobs.wikiCompilation));
  return props.changes.map((change) => {
    const reviewing = reviewedId === change.id;
    const proposalId = change.id;
    return (
      <div
        key={change.id}
        className="flex flex-col gap-2.5 rounded-lg border border-border/70 bg-muted/40 p-3 text-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="min-w-0 text-foreground">
            {change.goalTitle === null
              ? gt`Entries proposed from memory, waiting for your approval: ${{ count: change.entryCount.toLocaleString() }}`
              : gt`Changes by the Goal “${{ goal: change.goalTitle }}”, which join the wiki when it finishes: ${{ count: change.entryCount.toLocaleString() }}`}
          </span>
          <div className="flex gap-1.5">
            {change.goalTitle === null ? (
              <Button
                size="xs"
                variant="outline"
                disabled={locked}
                onClick={() =>
                  void run(
                    ContextAgentProjectKnowledgeJobCommand.cases.DiscardWikiProposal.make({
                      proposalId,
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
              variant={reviewing || change.goalTitle !== null ? "outline" : "default"}
              aria-expanded={reviewing}
              onClick={() => setReviewedId(reviewing ? null : change.id)}
            >
              {reviewing ? gt`Close` : gt({ context: "verb, shows what would change" })`Review`}
            </Button>
          </div>
        </div>
        {reviewing ? (
          <>
            <WikiChangeSummary target={props.target} changeId={change.id} />
            {change.goalTitle === null ? (
              <Button
                size="xs"
                className="self-end"
                disabled={locked}
                onClick={() =>
                  void run(
                    ContextAgentProjectKnowledgeJobCommand.cases.ApproveWikiProposal.make({
                      proposalId,
                    }),
                    gt`Could not approve the proposed wiki entries`,
                  )
                }
              >
                {gt({ context: "verb, adds proposed wiki entries to the wiki" })`Approve`}
              </Button>
            ) : null}
          </>
        ) : null}
      </div>
    );
  });
}

function WikiChangeSummary(props: {
  readonly target: ContextAgentProjectTarget;
  readonly changeId: string;
}) {
  const gt = useGT();
  const { environmentId, instanceId, projectId } = props.target;
  const query = useEnvironmentQuery(
    contextAgentSettingsEnvironment.projectWiki({
      environmentId,
      input: { instanceId, projectId, goalInstanceId: props.changeId },
    }),
  );
  if (query.error !== null) return <p className="text-destructive">{query.error}</p>;
  if (query.data === null || !isAvailableWiki(query.data)) return <Spinner size="sm" />;
  const { diffSummaryMarkdown, conflicts } = query.data.wiki;
  return (
    <>
      <pre className="max-h-96 overflow-auto rounded-md border border-border/60 bg-background/60 p-3 font-sans text-xs/relaxed whitespace-pre-wrap text-foreground">
        {diffSummaryMarkdown.trim() || gt`Nothing changes.`}
      </pre>
      {conflicts.length > 0 ? (
        <div className="flex flex-col gap-1 rounded-md border border-warning/40 bg-warning/5 p-2.5 text-warning-foreground">
          <p className="font-medium">{gt`Something else changed these too`}</p>
          {conflicts.map((conflict) => (
            <span key={wikiConflictKey(conflict)}>{conflict.key}</span>
          ))}
        </div>
      ) : null}
    </>
  );
}

const HISTORY_PREVIEW = 5;

/** What became part of the wiki, the latest first. */
export function WikiHistorySection({ wiki }: { readonly wiki: ContextAgentProjectWikiData }) {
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
        <SettingsRow
          key={change.goalInstanceId}
          title={wikiChangeTitle(change, m)}
          description={formatDateTimeTimestamp(change.openedAt, timestampFormat)}
          control={
            <span className="text-xs text-muted-foreground">
              {gt`Changed entries: ${{ count: change.entryCount.toLocaleString() }}`}
            </span>
          }
        />
      ))}
    </SettingsSection>
  );
}
