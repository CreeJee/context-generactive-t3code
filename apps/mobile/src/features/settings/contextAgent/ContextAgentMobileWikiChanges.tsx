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
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { Notice } from "../../../components/ui/Notice";
import { contextAgentSettingsEnvironment } from "../../../state/contextAgentSettings";
import { useEnvironmentQuery } from "../../../state/query";
import { SettingsSection } from "../components/SettingsSection";
import {
  type ContextAgentProjectTarget,
  type useKnowledgeJobs,
  useKnowledgeJobFailureText,
} from "./contextAgentKnowledgeJobs";
import { formatMobileTimestamp } from "./ContextAgentMobileSettingsShell";

type KnowledgeJobs = ReturnType<typeof useKnowledgeJobs>;

const isAvailableWiki = ContextAgentProjectWikiResult.guards.Available;
const isRunningCompile = ContextAgentWikiCompileState.guards.Running;

/** Looks through the project's memory for entries to propose to the wiki. */
export function WikiCompileRow({ knowledgeJobs }: { readonly knowledgeJobs: KnowledgeJobs }) {
  const gt = useGT();
  const { jobs, pending, run } = knowledgeJobs;
  if (jobs === null) return null;
  return (
    <View className="gap-2 border-t border-border-subtle px-4 py-3">
      <Text textRole="body" className="text-foreground">
        {gt`Propose entries from memory`}
      </Text>
      <WikiCompileStatus state={jobs.wikiCompilation} />
      {isRunningCompile(jobs.wikiCompilation) ? (
        <Button
          size="compact"
          label={gt`Stop`}
          disabled={pending}
          onPress={() =>
            void run(
              ContextAgentProjectKnowledgeJobCommand.cases.StopWiki.make({}),
              gt`Could not stop looking for wiki entries`,
            )
          }
        />
      ) : (
        <Button
          size="compact"
          label={gt`Find entries`}
          disabled={pending}
          onPress={() =>
            void run(
              ContextAgentProjectKnowledgeJobCommand.cases.StartWiki.make({}),
              gt`Could not start looking for wiki entries`,
            )
          }
        />
      )}
    </View>
  );
}

function WikiCompileStatus({ state }: { readonly state: ContextAgentWikiCompileState }) {
  const gt = useGT();
  const failureText = useKnowledgeJobFailureText();
  return (
    <Text textRole="footnote" className="text-foreground-muted">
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
    </Text>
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
      <View
        key={change.id}
        className="gap-2.5 rounded-xl border border-border-subtle bg-card-alt p-3"
      >
        <Text textRole="footnote" className="text-foreground">
          {change.goalTitle === null
            ? gt`Entries proposed from memory, waiting for your approval: ${{ count: change.entryCount.toLocaleString() }}`
            : gt`Changes by the Goal “${{ goal: change.goalTitle }}”, which join the wiki when it finishes: ${{ count: change.entryCount.toLocaleString() }}`}
        </Text>
        {reviewing ? <WikiChangeSummary target={props.target} changeId={change.id} /> : null}
        <View className="flex-row flex-wrap gap-2">
          <Button
            size="compact"
            label={reviewing ? gt`Close` : gt({ context: "verb, shows what would change" })`Review`}
            onPress={() => setReviewedId(reviewing ? null : change.id)}
          />
          {change.goalTitle === null && reviewing ? (
            <Button
              size="compact"
              tone="primary"
              label={gt({ context: "verb, adds proposed wiki entries to the wiki" })`Approve`}
              disabled={locked}
              onPress={() =>
                void run(
                  ContextAgentProjectKnowledgeJobCommand.cases.ApproveWikiProposal.make({
                    proposalId,
                  }),
                  gt`Could not approve the proposed wiki entries`,
                )
              }
            />
          ) : null}
          {change.goalTitle === null ? (
            <Button
              size="compact"
              label={gt({ context: "verb, throws away proposed wiki entries" })`Discard`}
              disabled={locked}
              onPress={() =>
                void run(
                  ContextAgentProjectKnowledgeJobCommand.cases.DiscardWikiProposal.make({
                    proposalId,
                  }),
                  gt`Could not discard the proposed wiki entries`,
                )
              }
            />
          ) : null}
        </View>
      </View>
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
  if (query.error !== null) return <Notice tone="danger" message={query.error} />;
  if (query.data === null || !isAvailableWiki(query.data)) {
    return <AppActivityIndicator size="small" />;
  }
  const { diffSummaryMarkdown, conflicts } = query.data.wiki;
  return (
    <>
      <View className="rounded-lg border border-border-subtle bg-grouped-card p-3">
        <Text selectable textRole="footnote" className="text-foreground">
          {diffSummaryMarkdown.trim() || gt`Nothing changes.`}
        </Text>
      </View>
      {conflicts.length > 0 ? (
        <View className="gap-1 rounded-lg border border-warning-border bg-card-alt p-3">
          <Text textRole="footnote" className="font-t3-medium text-warning-foreground">
            {gt`Something else changed these too`}
          </Text>
          {conflicts.map((conflict) => (
            <Text
              key={wikiConflictKey(conflict)}
              textRole="caption"
              className="text-warning-foreground"
            >
              {conflict.key}
            </Text>
          ))}
        </View>
      ) : null}
    </>
  );
}

const HISTORY_PREVIEW = 5;

/** What became part of the wiki, the latest first. */
export function WikiHistorySection({ wiki }: { readonly wiki: ContextAgentProjectWikiData }) {
  const gt = useGT();
  const m = useMessages();
  const [expanded, setExpanded] = useState(false);
  const history = wikiHistory(wiki);
  if (history.length === 0) return null;
  return (
    <SettingsSection title={gt`Change history`}>
      <View className="gap-3 px-4 py-3">
        {(expanded ? history : history.slice(0, HISTORY_PREVIEW)).map((change) => (
          <View key={change.goalInstanceId} className="gap-0.5">
            <Text textRole="body" className="text-foreground">
              {wikiChangeTitle(change, m)}
            </Text>
            <Text textRole="caption" className="text-foreground-muted">
              {formatMobileTimestamp(change.openedAt)} ·{" "}
              {gt`Changed entries: ${{ count: change.entryCount.toLocaleString() }}`}
            </Text>
          </View>
        ))}
        {history.length > HISTORY_PREVIEW ? (
          <Button
            size="compact"
            label={expanded ? gt`Show fewer` : gt`Show all`}
            onPress={() => setExpanded((shown) => !shown)}
          />
        ) : null}
      </View>
    </SettingsSection>
  );
}
