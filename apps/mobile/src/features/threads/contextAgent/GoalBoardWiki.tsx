import {
  adrStatusText,
  APPROVE_SPEC_ANSWER,
  domainRuleSourceText,
  hasWikiToShow,
  REOPEN_SPEC_ANSWER,
  wikiConflictText,
  wikiSpecDraftText,
} from "@t3tools/client-runtime/context-agent-board-content";
import { WIKI_OVERLAY_STATUS_LABELS } from "@t3tools/client-runtime/context-agent-board-presentation";
import type {
  ContextAgentGoalWiki,
  ContextAgentWikiConflict,
} from "@t3tools/contracts/contextAgentBoard";
import { T, useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { BoardAnswers, type GoalBoardAccess, useBoardCommand } from "./GoalBoardAnswers";
import { GoalBoardFold, GoalBoardHeading } from "./GoalBoardFold";

function WikiConflictList({
  conflicts,
}: {
  readonly conflicts: ReadonlyArray<ContextAgentWikiConflict>;
}) {
  const m = useMessages();
  if (conflicts.length === 0) return null;
  return (
    <View className="gap-1 rounded-xl border border-warning-border bg-card-alt p-2.5">
      {conflicts.map((conflict, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- multiple conflicts may touch the same key
        <Text key={`${conflict.key}-${index}`} className="text-xs text-warning-foreground">
          {wikiConflictText(conflict, m)}
        </Text>
      ))}
    </View>
  );
}

/** Checkpoint ① prompt in WaitingSection before cards execute. */
export function WikiSpecPrompt(props: GoalBoardAccess & { readonly wiki: ContextAgentGoalWiki }) {
  const { wiki } = props;
  const gt = useGT();
  const m = useMessages();
  return (
    <View className="gap-1.5">
      <Text className="font-t3-medium text-sm text-foreground">
        {gt`Review and approve the Goal's spec before cards run.`}
      </Text>
      <Text className="text-xs leading-normal text-foreground-muted">
        {wikiSpecDraftText(wiki, m)}
      </Text>
      <WikiConflictList conflicts={wiki.conflicts} />
      <BoardAnswers {...props} answers={[APPROVE_SPEC_ANSWER]} />
    </View>
  );
}

/** Goal's domain rules, ADRs, vocabulary, conflicts, and Checkpoint ① approve/reopen controls. */
export function WikiSection(props: GoalBoardAccess & { readonly wiki: ContextAgentGoalWiki }) {
  const { wiki } = props;
  const gt = useGT();
  const m = useMessages();
  const command = useBoardCommand(props);
  if (!hasWikiToShow(wiki)) return null;
  return (
    <View className="gap-2">
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <View className="flex-row items-center gap-2">
          <GoalBoardHeading>
            <T context="heading of a context-agent Goal's wiki and spec">Spec & wiki</T>
          </GoalBoardHeading>
          {wiki.overlayStatus === null ? null : (
            <Text className="text-xs text-foreground-muted">
              {m(WIKI_OVERLAY_STATUS_LABELS[wiki.overlayStatus])}
            </Text>
          )}
        </View>
        {props.canOperate && wiki.overlayStatus === "draft" ? (
          <Button
            size="compact"
            tone="primary"
            label={m(APPROVE_SPEC_ANSWER.label)}
            disabled={command.busy || !wiki.hasSpec}
            onPress={() => void command.run(APPROVE_SPEC_ANSWER.command)}
          />
        ) : props.canOperate && wiki.overlayStatus === "approved" ? (
          <Button
            size="compact"
            tone="secondary"
            label={m(REOPEN_SPEC_ANSWER.label)}
            disabled={command.busy}
            onPress={() => void command.run(REOPEN_SPEC_ANSWER.command)}
          />
        ) : null}
      </View>
      {command.status}
      <WikiConflictList conflicts={wiki.conflicts} />

      {wiki.domainPages.length === 0 ? null : (
        <View className="gap-1">
          <GoalBoardFold
            label={gt`Domain rules`}
            count={wiki.domainPages.length}
            startsOpen={wiki.overlayStatus === "draft"}
          >
            <View className="gap-2 pl-4">
              {wiki.domainPages.map((page) => (
                <View key={page.slug} className="gap-1">
                  <Text className="font-t3-medium text-xs text-foreground">
                    {page.title}
                    {page.fromOverlay ? ` · ${gt`Changed`}` : null}
                  </Text>
                  {page.summary === "" ? null : (
                    <Text className="text-xs text-foreground-muted">{page.summary}</Text>
                  )}
                  {page.rules.map((rule) => (
                    <View key={rule.ruleId} className="gap-0.5 border-l border-border pl-2">
                      <Text selectable className="text-xs text-foreground">
                        <Text className="font-mono text-2xs text-foreground-muted">
                          {rule.ruleId}{" "}
                        </Text>
                        {rule.body}
                      </Text>
                      <Text className="text-2xs text-foreground-muted">
                        {domainRuleSourceText(rule, m)}
                      </Text>
                    </View>
                  ))}
                </View>
              ))}
            </View>
          </GoalBoardFold>
        </View>
      )}

      {wiki.adrs.length === 0 ? null : (
        <View className="gap-1">
          <GoalBoardFold label={gt`ADRs`} count={wiki.adrs.length} startsOpen={false}>
            <View className="gap-2 pl-4">
              {wiki.adrs.map((adr) => (
                <View key={adr.adrId} className="gap-0.5">
                  <Text className="font-t3-medium text-xs text-foreground">
                    <Text className="font-mono text-2xs text-foreground-muted">{adr.adrId} </Text>
                    {`${adr.title} · ${adrStatusText(adr, m)}`}
                    {adr.fromOverlay ? ` · ${gt`Changed`}` : null}
                  </Text>
                  <Text className="text-xs text-foreground-muted">{adr.problem}</Text>
                  <Text className="text-xs text-foreground">{adr.decision}</Text>
                  {adr.invariants.map((invariant, index) => (
                    // oxlint-disable-next-line react/no-array-index-key -- invariants have no stable id
                    <Text key={index} className="text-2xs text-foreground-muted">
                      {`• ${invariant}`}
                    </Text>
                  ))}
                </View>
              ))}
            </View>
          </GoalBoardFold>
        </View>
      )}

      {wiki.vocabularyTerms.length === 0 ? null : (
        <View className="gap-1">
          <GoalBoardFold
            label={gt`Vocabulary`}
            count={wiki.vocabularyTerms.length}
            startsOpen={false}
          >
            <View className="gap-1.5 pl-4">
              {wiki.vocabularyTerms.map((entry) => (
                <View key={entry.domainTerm} className="gap-0.5">
                  <Text className="font-t3-medium text-xs text-foreground">
                    {entry.domainTerm}
                    {" ↔ "}
                    <Text className="font-mono">{entry.codeTerm}</Text>
                    {entry.fromOverlay ? ` · ${gt`Changed`}` : null}
                  </Text>
                  <Text className="text-xs text-foreground-muted">{entry.meaning}</Text>
                  {entry.forbiddenSynonyms.length === 0 ? null : (
                    <Text className="text-2xs text-foreground-muted">
                      {gt`Avoid: ${{ terms: entry.forbiddenSynonyms.join(", ") }}`}
                    </Text>
                  )}
                </View>
              ))}
            </View>
          </GoalBoardFold>
        </View>
      )}
    </View>
  );
}
