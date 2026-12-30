import {
  adrStatusText,
  APPROVE_SPEC_ANSWER,
  domainRuleSourceText,
  goalWikiChanges,
  REOPEN_SPEC_ANSWER,
  wikiConflictText,
  wikiProvenanceText,
  wikiSpecDraftText,
} from "@t3tools/client-runtime/context-agent-board-content";
import {
  WIKI_ENTRY_KIND_LABELS,
  WIKI_OVERLAY_STATUS_LABELS,
} from "@t3tools/client-runtime/context-agent-board-presentation";
import type {
  ContextAgentGoalWiki,
  ContextAgentWikiConflict,
} from "@t3tools/contracts/contextAgentBoard";
import { T, useGT, useMessages } from "gt-react";
import { BookOpenIcon, TriangleAlertIcon } from "lucide-react";

import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { BoardAnswers, type GoalBoardAccess, useBoardCommand } from "./GoalBoardAnswers";
import { GoalBoardFold } from "./GoalBoardFold";

function WikiConflictList({
  conflicts,
}: {
  readonly conflicts: ReadonlyArray<ContextAgentWikiConflict>;
}) {
  const m = useMessages();
  if (conflicts.length === 0) return null;
  return (
    <ul className="flex flex-col gap-1 rounded-md border border-warning/40 bg-warning/5 px-2 py-1.5 text-xs text-warning-foreground">
      {conflicts.map((conflict, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- multiple conflicts may touch the same key
        <li key={`${conflict.key}-${index}`} className="flex items-start gap-1.5">
          <TriangleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <span>{wikiConflictText(conflict, m)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Checkpoint ① prompt in WaitingSection before cards execute. */
export function WikiSpecPrompt(props: GoalBoardAccess & { readonly wiki: ContextAgentGoalWiki }) {
  const { wiki } = props;
  const gt = useGT();
  const m = useMessages();
  return (
    <div data-wiki-spec-wait className="flex flex-col gap-1.5 text-xs">
      <p className="font-medium text-foreground/85">
        {gt`Review and approve the Goal's spec before cards run.`}
      </p>
      <p className="text-muted-foreground">{wikiSpecDraftText(wiki, m)}</p>
      <WikiConflictList conflicts={wiki.conflicts} />
      <BoardAnswers {...props} answers={[APPROVE_SPEC_ANSWER]} />
    </div>
  );
}

const OVERLAY_STATUS_VARIANTS = {
  draft: "warning",
  approved: "info",
  promoted: "success",
  discarded: "secondary",
} as const;

/** What the Goal changes in the wiki, its conflicts, and Checkpoint ① approve/reopen controls. */
export function WikiSection(props: GoalBoardAccess & { readonly wiki: ContextAgentGoalWiki }) {
  const { wiki } = props;
  const gt = useGT();
  const m = useMessages();
  const command = useBoardCommand(props);
  if (wiki.overlayStatus === null) return null;
  const { domainPages, knowledgeArticles, adrs, vocabularyTerms, removedEntries } =
    goalWikiChanges(wiki);
  return (
    <section aria-labelledby="context-agent-board-wiki" data-board-wiki className="px-3 pt-1">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <BookOpenIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <h3
            id="context-agent-board-wiki"
            className="text-2xs font-medium text-muted-foreground select-none"
          >
            <T context="heading of a context-agent Goal's wiki and spec">Spec & wiki</T>
          </h3>
          <Badge size="sm" variant={OVERLAY_STATUS_VARIANTS[wiki.overlayStatus]}>
            {m(WIKI_OVERLAY_STATUS_LABELS[wiki.overlayStatus])}
          </Badge>
        </div>
        {props.canOperate && wiki.overlayStatus === "draft" ? (
          <Button
            size="xs"
            variant="outline"
            disabled={command.busy || !wiki.hasSpec}
            onClick={() => void command.run(APPROVE_SPEC_ANSWER.command)}
          >
            {m(APPROVE_SPEC_ANSWER.label)}
          </Button>
        ) : props.canOperate && wiki.overlayStatus === "approved" ? (
          <Button
            size="xs"
            variant="ghost"
            disabled={command.busy}
            onClick={() => void command.run(REOPEN_SPEC_ANSWER.command)}
          >
            {m(REOPEN_SPEC_ANSWER.label)}
          </Button>
        ) : null}
      </div>
      {command.status}
      <div className="flex flex-col gap-1.5">
        <WikiConflictList conflicts={wiki.conflicts} />

        {removedEntries.length === 0 ? null : (
          <div className="flex flex-col">
            <GoalBoardFold
              label={gt({ context: "entries a Goal deletes from the wiki" })`Removed`}
              count={removedEntries.length}
              startsOpen={wiki.overlayStatus === "draft"}
              rowClassName="px-1"
            >
              <ul className="flex flex-col gap-1 ps-5 pt-1 text-xs">
                {removedEntries.map(({ kind, key, name }) => (
                  <li key={`${kind}-${key}`} className="wrap-anywhere text-foreground/85">
                    <span className="me-1 text-muted-foreground">
                      {m(WIKI_ENTRY_KIND_LABELS[kind])}
                    </span>{" "}
                    {name}
                  </li>
                ))}
              </ul>
            </GoalBoardFold>
          </div>
        )}

        {domainPages.length === 0 ? null : (
          <div className="flex flex-col">
            <GoalBoardFold
              label={gt`Domain rules`}
              count={domainPages.length}
              startsOpen={wiki.overlayStatus === "draft"}
              rowClassName="px-1"
            >
              <ul className="flex flex-col gap-2 ps-5 pt-1 text-xs">
                {domainPages.map((page) => (
                  <li key={page.slug} className="flex flex-col gap-1">
                    <span className="font-medium text-foreground/90">{page.title}</span>
                    {page.summary === "" ? null : (
                      <p className="wrap-anywhere text-muted-foreground">{page.summary}</p>
                    )}
                    <ul className="flex flex-col gap-1 border-s border-border/60 ps-2">
                      {page.rules.map((rule) => (
                        <li key={rule.ruleId} className="flex flex-col gap-0.5">
                          <p className="wrap-anywhere text-foreground/85">
                            <span className="me-1 font-mono text-2xs text-muted-foreground">
                              {rule.ruleId}
                            </span>{" "}
                            {rule.body}
                          </p>
                          <p className="wrap-anywhere text-2xs text-muted-foreground">
                            {domainRuleSourceText(rule, m)}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </GoalBoardFold>
          </div>
        )}

        {knowledgeArticles.length === 0 ? null : (
          <div className="flex flex-col">
            <GoalBoardFold
              label={gt`Background knowledge`}
              count={knowledgeArticles.length}
              startsOpen={false}
              rowClassName="px-1"
            >
              <ul className="flex flex-col gap-2 ps-5 pt-1 text-xs">
                {knowledgeArticles.map((article) => (
                  <li key={article.slug} className="flex flex-col gap-0.5">
                    <span className="font-medium text-foreground/90">{article.title}</span>
                    <p className="wrap-anywhere text-muted-foreground">{article.summary}</p>
                    <p className="wrap-anywhere whitespace-pre-wrap text-foreground/85">
                      {article.body}
                    </p>
                    <p className="wrap-anywhere text-2xs text-muted-foreground">
                      {wikiProvenanceText(article.provenance, m)}
                    </p>
                  </li>
                ))}
              </ul>
            </GoalBoardFold>
          </div>
        )}

        {adrs.length === 0 ? null : (
          <div className="flex flex-col">
            <GoalBoardFold
              label={gt`ADRs`}
              count={adrs.length}
              startsOpen={false}
              rowClassName="px-1"
            >
              <ul className="flex flex-col gap-2 ps-5 pt-1 text-xs">
                {adrs.map((adr) => (
                  <li key={adr.adrId} className="flex flex-col gap-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-2xs text-muted-foreground">{adr.adrId}</span>
                      <span className="font-medium text-foreground/90">{adr.title}</span>
                      <Badge
                        size="sm"
                        variant={adr.status === "superseded" ? "warning" : "secondary"}
                      >
                        {adrStatusText(adr, m)}
                      </Badge>
                    </div>
                    <p className="wrap-anywhere text-muted-foreground">{adr.problem}</p>
                    <p className="wrap-anywhere text-foreground/85">{adr.decision}</p>
                    {adr.invariants.length === 0 ? null : (
                      <ul className="ms-4 list-disc text-2xs text-muted-foreground">
                        {adr.invariants.map((invariant, index) => (
                          // oxlint-disable-next-line react/no-array-index-key -- invariants have no stable id
                          <li key={index} className="wrap-anywhere">
                            {invariant}
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            </GoalBoardFold>
          </div>
        )}

        {vocabularyTerms.length === 0 ? null : (
          <div className="flex flex-col">
            <GoalBoardFold
              label={gt`Vocabulary`}
              count={vocabularyTerms.length}
              startsOpen={false}
              rowClassName="px-1"
            >
              <ul className="flex flex-col gap-1.5 ps-5 pt-1 text-xs">
                {vocabularyTerms.map((entry) => (
                  <li key={entry.domainTerm} className="flex flex-col gap-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-foreground/90">{entry.domainTerm}</span>
                      <span className="text-muted-foreground">{" ↔ "}</span>
                      <span className="font-mono text-foreground/85">{entry.codeTerm}</span>
                    </div>
                    <p className="wrap-anywhere text-muted-foreground">{entry.meaning}</p>
                    {entry.forbiddenSynonyms.length === 0 ? null : (
                      <p className="text-2xs text-muted-foreground">
                        {gt`Avoid: ${{ terms: entry.forbiddenSynonyms.join(", ") }}`}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </GoalBoardFold>
          </div>
        )}
      </div>
    </section>
  );
}
