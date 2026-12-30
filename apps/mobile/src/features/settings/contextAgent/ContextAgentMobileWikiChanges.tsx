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
import { useGT, useMessages } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { Notice } from "../../../components/ui/Notice";
import { contextAgentSettingsEnvironment } from "../../../state/contextAgentSettings";
import { useEnvironmentQuery } from "../../../state/query";
import { SettingsSection } from "../components/SettingsSection";
import type { ContextAgentProjectTarget, useMemoryBatches } from "./contextAgentMemoryBatches";
import { formatMobileTimestamp } from "./ContextAgentMobileSettingsShell";

type MemoryBatches = ReturnType<typeof useMemoryBatches>;

const isAvailableWiki = ContextAgentProjectWikiResult.guards.Available;
const isDraftingWiki = ContextAgentWikiDraftingState.guards.Running;

/** Looks through the project's memory for entries to propose to the wiki. */
export function WikiDraftingRow({ memoryBatches }: { readonly memoryBatches: MemoryBatches }) {
  const gt = useGT();
  const m = useMessages();
  const { jobs, pending, run } = memoryBatches;
  if (jobs === null) return null;
  return (
    <View className="gap-2 border-t border-border-subtle px-4 py-3">
      <Text textRole="body" className="text-foreground">
        {gt`Memory Batch Wiki Drafting`}
      </Text>
      <Text textRole="footnote" className="text-foreground-muted">
        {m(wikiDraftingLabel(jobs.wikiDrafting))}
      </Text>
      {isDraftingWiki(jobs.wikiDrafting) ? (
        <Button
          size="compact"
          label={gt`Stop`}
          disabled={pending}
          onPress={() =>
            void run(
              ContextAgentProjectMemoryBatchCommand.cases.StopWiki.make({}),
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
              ContextAgentProjectMemoryBatchCommand.cases.StartWiki.make({}),
              gt`Could not start looking for wiki entries`,
            )
          }
        />
      )}
    </View>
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
      <View
        key={change.id}
        className="gap-2.5 rounded-xl border border-border-subtle bg-card-alt p-3"
      >
        <Text textRole="footnote" className="text-foreground">
          {m(pendingWikiChangeLabel(change))}
        </Text>
        {reviewing ? (
          <WikiChangeSummary target={props.target} changeId={change.id}>
            {proposal ? (
              <Button
                size="compact"
                tone="primary"
                label={gt({ context: "verb, adds proposed wiki entries to the wiki" })`Approve`}
                disabled={locked}
                onPress={() =>
                  void run(
                    ContextAgentProjectMemoryBatchCommand.cases.ApproveWikiProposal.make({
                      proposalId: change.id,
                    }),
                    gt`Could not approve the proposed wiki entries`,
                  )
                }
              />
            ) : null}
          </WikiChangeSummary>
        ) : null}
        <View className="flex-row flex-wrap gap-2">
          <Button
            size="compact"
            label={reviewing ? gt`Close` : gt({ context: "verb, shows what would change" })`Review`}
            onPress={() => setReviewedId(reviewing ? null : change.id)}
          />
          {proposal ? (
            <Button
              size="compact"
              label={gt({ context: "verb, throws away proposed wiki entries" })`Discard`}
              disabled={locked}
              onPress={() =>
                void run(
                  ContextAgentProjectMemoryBatchCommand.cases.DiscardWikiProposal.make({
                    proposalId: change.id,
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
  readonly history?: boolean;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, instanceId, projectId } = props.target;
  const query = useEnvironmentQuery(
    contextAgentSettingsEnvironment.projectWiki({
      environmentId,
      input: { instanceId, projectId, goalInstanceId: props.changeId },
    }),
  );
  if (query.error !== null) return <Notice tone="danger" message={query.error} />;
  if (query.data === null) return <AppActivityIndicator size="small" />;
  if (!isAvailableWiki(query.data)) {
    return (
      <Text
        textRole="footnote"
        className="text-foreground-muted"
      >{gt`Update and restart the context-agent engine to see the project's wiki.`}</Text>
    );
  }
  const { diffSummaryMarkdown, conflicts } = query.data.wiki;
  return (
    <>
      <View className="rounded-lg border border-border-subtle bg-grouped-card p-3">
        <Text selectable textRole="footnote" className="text-foreground">
          {props.history
            ? wikiHistoryText(query.data.wiki, m, (iso) => formatMobileTimestamp(iso))
            : diffSummaryMarkdown.trim() || gt`Nothing changes.`}
        </Text>
      </View>
      {!props.history && conflicts.length > 0 ? (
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
              {change.status === "discarded"
                ? gt`Discarded draft`
                : gt`Changed entries: ${{ count: change.entryCount.toLocaleString() }}`}
            </Text>
            {change.origin === "goal" ? (
              <Button
                size="compact"
                label={selected === change.goalInstanceId ? gt`Close` : gt`View history`}
                onPress={() =>
                  select(selected === change.goalInstanceId ? null : change.goalInstanceId)
                }
              />
            ) : null}
            {selected === change.goalInstanceId ? (
              <WikiChangeSummary
                key={change.goalInstanceId}
                target={target}
                changeId={change.goalInstanceId}
                history
              />
            ) : null}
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
