/**
 * What web and mobile share to show a context-agent project's wiki and vocabulary.
 *
 * @module client-runtime/contextAgentWiki
 */
import {
  type ContextAgentAppSettings,
  type ContextAgentChallengedProvenance,
  ContextAgentProjectVocabularyCommand,
  type ContextAgentProjectVocabularyEntry,
  type ContextAgentProjectOverlaySummary,
  type ContextAgentProjectQuestion,
  type ContextAgentProjectWikiData,
  ContextAgentWikiCompileState,
  type ContextAgentWikiProposal,
} from "@t3tools/contracts/contextAgentSettings";
import {
  type ContextAgentDomainQuestion,
  ContextAgentWikiConflict,
  type ContextAgentWikiOverlayOrigin,
  type ContextAgentWikiProvenance,
} from "@t3tools/contracts/contextAgentBoard";
import * as Arr from "effect/Array";
import * as Equal from "effect/Equal";
import { type M, mSource, msg, type Msg } from "gt-i18n";

import { QUESTION_RESOLUTION_LABELS } from "./contextAgentBoardPresentation.ts";
import { KNOWLEDGE_JOB_FAILURE_LABELS } from "./contextAgentMemory.ts";

export interface ContextAgentProjectChoice {
  readonly id: string;
  readonly name: string;
  readonly root: string;
}

/** The app's projects, in the order Goals run in, then the others. */
export function contextAgentProjects(
  settings: ContextAgentAppSettings,
): ReadonlyArray<ContextAgentProjectChoice> {
  const byId = new Map<string, ContextAgentProjectChoice>();
  for (const { id, name, root } of [...settings.goals.projectOrder, ...settings.recall.projects]) {
    if (!byId.has(id)) byId.set(id, { id, name, root });
  }
  return [...byId.values()];
}

/** The project a page shows: the one chosen, or else the one in `preferredRoot`, or the first. */
export const shownContextAgentProject = (
  projects: ReadonlyArray<ContextAgentProjectChoice>,
  {
    chosenId,
    preferredRoot,
  }: { readonly chosenId: string | null; readonly preferredRoot: string | undefined },
): ContextAgentProjectChoice | null =>
  projects.find(({ id }) => id === chosenId) ??
  projects.find(({ root }) => root === preferredRoot) ??
  projects[0] ??
  null;

/** Every wiki document as one Markdown text. */
export function wikiMarkdown(wiki: ContextAgentProjectWikiData): string {
  return Object.entries(wiki.markdownFiles)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, body]) => `<!-- ${path} -->\n${body.trimEnd()}`)
    .join("\n\n---\n\n");
}

function questionNeedsAttention({ question }: ContextAgentProjectQuestion): boolean {
  const resolution = question.answer?.resolution;
  return (
    resolution === undefined ||
    resolution === "reconciling" ||
    resolution === "unapplied_post_merge"
  );
}

/** A change that is not in the wiki yet: a proposal from memory, or the work of a running Goal. */
export interface PendingWikiChange {
  readonly id: string;
  /** Null for a proposal from memory, which waits for the user's approval. */
  readonly goalTitle: string | null;
  readonly entryCount: number;
}

/**
 * The changes waiting to join the wiki. `proposals` come from the app's jobs, which are read again
 * while one runs, so they hold a proposal before the wiki is read again.
 */
export function pendingWikiChanges(
  wiki: ContextAgentProjectWikiData,
  proposals: ReadonlyArray<ContextAgentWikiProposal>,
): ReadonlyArray<PendingWikiChange> {
  return [
    ...proposals.map(({ proposalId, entryCount }) => ({
      id: proposalId,
      goalTitle: null,
      entryCount,
    })),
    ...wiki.overlays
      .filter(
        ({ origin, status, entryCount }) =>
          origin === "goal" && (status === "draft" || status === "approved") && entryCount > 0,
      )
      .map(({ goalInstanceId, sessionTitle, entryCount }) => ({
        id: goalInstanceId,
        goalTitle: sessionTitle ?? goalInstanceId,
        entryCount,
      })),
  ];
}

/** Changes that became part of the wiki, the latest first. */
export const wikiHistory = (wiki: ContextAgentProjectWikiData) =>
  wiki.overlays
    .filter(({ promotedRevision }) => promotedRevision !== null)
    .sort((a, b) => (b.promotedRevision ?? 0) - (a.promotedRevision ?? 0));

const WIKI_CHANGE_ORIGIN_LABELS = {
  goal: msg({ context: "where a change to the project wiki came from" })`Goal`,
  wiki_proposal: msg({ context: "where a change to the project wiki came from" })`From memory`,
  user_edit: msg({ context: "where a change to the project wiki came from" })`Edited by you`,
} satisfies Record<ContextAgentWikiOverlayOrigin, string | Msg>;

export const wikiChangeTitle = (
  change: ContextAgentProjectOverlaySummary,
  m: (label: string | Msg) => string,
): string =>
  change.sessionTitle ??
  m(WIKI_CHANGE_ORIGIN_LABELS[change.editedByUser === true ? "user_edit" : change.origin]);

export const wikiConflictKey = (conflict: ContextAgentWikiConflict): string =>
  ContextAgentWikiConflict.match(conflict, {
    OverlayOverlap: (c) => `${c.kind}:${c.key}:overlap:${c.otherGoalInstanceId}`,
    BaseChanged: (c) => `${c.kind}:${c.key}:base:${c.changedRevision}`,
  });

/** The vocabulary to show: an app that cannot change it gives only the wiki's own terms. */
const vocabularyEntries = (
  wiki: ContextAgentProjectWikiData,
): ReadonlyArray<ContextAgentProjectVocabularyEntry> =>
  wiki.vocabulary ??
  wiki.vocabularyTerms.map(({ domainTerm, codeTerm, meaning, forbiddenSynonyms }) => ({
    term: domainTerm,
    codeTerm,
    meaning,
    forbiddenSynonyms,
  }));

export type WikiTab = "documents" | "decisions" | "vocabulary" | "questions";

/** What the wiki page shows: a part of the wiki, what narrows it, and the entry a link led to. */
export interface WikiView {
  readonly tab: WikiTab;
  readonly filter: string;
  readonly onlyOpenQuestions: boolean;
  /** Null shows the questions for every role. */
  readonly recipientRole: string | null;
  readonly highlightedRule: string | null;
  readonly highlightedQuestion: string | null;
}

export const initialWikiView: WikiView = {
  tab: "documents",
  filter: "",
  onlyOpenQuestions: true,
  recipientRole: null,
  highlightedRule: null,
  highlightedQuestion: null,
};

export const showDomainRule = (view: WikiView, ruleKey: string): WikiView => ({
  ...view,
  tab: "documents",
  filter: "",
  highlightedRule: ruleKey,
});

/** Leaves out every filter that could hide the question. */
export const showDomainQuestion = (view: WikiView, questionId: string): WikiView => ({
  ...view,
  tab: "questions",
  filter: "",
  onlyOpenQuestions: false,
  recipientRole: null,
  highlightedQuestion: questionId,
});

export const showDomainPage = (view: WikiView, slug: string): WikiView => ({
  ...view,
  tab: "documents",
  filter: slug,
});

/** The wiki's entries as `view` narrows them, each with what refers to it. */
export function wikiContent(wiki: ContextAgentProjectWikiData, view: WikiView) {
  const needle = view.filter.trim().toLowerCase();
  const isShown = (fields: ReadonlyArray<string>) =>
    fields.some((field) => field.toLowerCase().includes(needle));
  const vocabulary = vocabularyEntries(wiki);
  const openQuestions = wiki.questions.filter(questionNeedsAttention);
  const challengedByNode = new Map(wiki.challengedProvenance.map((entry) => [entry.nodeId, entry]));
  const challengedOf = ({ nodeId }: ContextAgentWikiProvenance) =>
    nodeId === undefined ? null : (challengedByNode.get(nodeId) ?? null);
  const supersededAdrs = Arr.groupBy(
    wiki.adrs.filter(({ status }) => status === "superseded"),
    ({ supersededBy }) => supersededBy ?? "",
  );
  const tabs: ReadonlyArray<{ readonly tab: WikiTab; readonly label: string | Msg }> = [
    {
      tab: "documents",
      label: msg`Documents ${{ count: wiki.domainPages.length + wiki.knowledgeArticles.length }}`,
    },
    { tab: "decisions", label: msg`Decisions ${{ count: wiki.adrs.length }}` },
    { tab: "vocabulary", label: msg`Vocabulary ${{ count: vocabulary.length }}` },
    { tab: "questions", label: msg`Questions ${{ count: openQuestions.length }}` },
  ];
  return {
    tabs,
    domainPages: wiki.domainPages
      .filter(({ slug, title, summary, rules }) =>
        isShown([
          slug,
          title,
          summary,
          ...rules.flatMap((rule) => [rule.ruleId, rule.body, rule.provenance.quote]),
        ]),
      )
      .map((page) => ({
        ...page,
        rules: page.rules.map((rule) => {
          const key = `${rule.slug}/${rule.ruleId}`;
          return {
            ...rule,
            key,
            challenged: challengedOf(rule.provenance),
            openQuestions: openQuestions.filter(({ question }) =>
              question.affectedRuleIds.includes(key),
            ),
          };
        }),
      })),
    knowledgeArticles: wiki.knowledgeArticles
      .filter(({ slug, title, summary, body, relatedDomainSlugs }) =>
        isShown([slug, title, summary, body, ...relatedDomainSlugs]),
      )
      .map((article) => ({
        ...article,
        challenged: challengedOf(article.provenance),
        markdown: `# ${article.title}\n\n${article.summary}\n\n${article.body}`,
      })),
    adrs: wiki.adrs
      .filter((adr) =>
        isShown([
          adr.adrId,
          adr.title,
          adr.problem,
          adr.decision,
          ...adr.invariants,
          ...adr.relatedDomainSlugs,
          ...adr.modulePaths,
        ]),
      )
      .map((adr) => ({
        ...adr,
        supersedes: (supersededAdrs[adr.adrId] ?? []).map(({ adrId }) => adrId),
      })),
    vocabulary,
    shownVocabulary: vocabulary.filter(({ term, codeTerm, meaning, forbiddenSynonyms }) =>
      isShown([term, codeTerm ?? "", meaning, ...forbiddenSynonyms]),
    ),
    questions: wiki.questions.filter(
      (entry) =>
        (!view.onlyOpenQuestions || questionNeedsAttention(entry)) &&
        (view.recipientRole === null || entry.question.recipientRole === view.recipientRole) &&
        isShown([
          entry.question.question,
          entry.question.context,
          entry.question.recipientRole,
          entry.sessionTitle ?? "",
          ...entry.question.affectedRuleIds,
        ]),
    ),
    recipientRoles: [...new Set(wiki.questions.map(({ question }) => question.recipientRole))],
  };
}

/** That later memory changed what an entry rests on, how often, and why the last time. */
export function challengedProvenanceText(
  { appliedCount, unconfirmedCount, latestReason }: ContextAgentChallengedProvenance,
  resolve: M = mSource,
): string {
  const text = `${resolve(msg("Backing memory was corrected or retracted"))} (${appliedCount} ${resolve(msg("applied"))}, ${unconfirmedCount} ${resolve(msg("unconfirmed"))})`;
  return latestReason ? `${text}: ${latestReason}` : text;
}

export const domainQuestionStatusLabel = ({ answer }: ContextAgentDomainQuestion): string | Msg =>
  answer === null
    ? msg("Unanswered · running on default")
    : QUESTION_RESOLUTION_LABELS[answer.resolution];

/** Where the search for wiki entries in the project's memory stands. */
export const wikiCompileLabel = (state: ContextAgentWikiCompileState): string | Msg =>
  ContextAgentWikiCompileState.match(state, {
    Idle: () =>
      msg(
        "Reads notes, plans and corrections, and proposes rules, decisions and vocabulary. Nothing joins the wiki until you approve it.",
      ),
    Running: ({ clustersDone, clustersTotal, entriesPrepared }) =>
      msg`Reading memory: ${{ done: clustersDone.toLocaleString() }} / ${{ total: clustersTotal.toLocaleString() }} topics, ${{ count: entriesPrepared.toLocaleString() }} entries so far`,
    Completed: ({ added, clustersProcessed }) => {
      const proposed =
        added.domainPages +
        added.domainRules +
        added.knowledgeArticles +
        added.adrs +
        added.vocabularyTerms;
      return proposed === 0
        ? msg`Read ${{ total: clustersProcessed.toLocaleString() }} topics and found nothing new.`
        : msg`Read ${{ total: clustersProcessed.toLocaleString() }} topics and proposed ${{ count: proposed.toLocaleString() }} entries.`;
    },
    Failed: ({ failure }) => KNOWLEDGE_JOB_FAILURE_LABELS[failure],
    Stopped: () => msg("Stopped before anything was proposed."),
  });

export const pendingWikiChangeLabel = ({
  goalTitle,
  entryCount,
}: PendingWikiChange): string | Msg =>
  goalTitle === null
    ? msg`Entries proposed from memory, waiting for your approval: ${{ count: entryCount.toLocaleString() }}`
    : msg`Changes by the Goal “${{ goal: goalTitle }}”, which join the wiki when it finishes: ${{ count: entryCount.toLocaleString() }}`;

/** How long the app lets a vocabulary name and a meaning be, and how many expressions to avoid it keeps. */
const VOCABULARY_NAME_LIMIT = 80;
const VOCABULARY_MEANING_LIMIT = 400;
export const VOCABULARY_SYNONYM_LIMIT = 10;

/** A vocabulary term as its form holds it, with one expression to avoid on each line. */
export interface VocabularyDraft {
  readonly term: string;
  readonly codeTerm: string;
  readonly meaning: string;
  readonly forbiddenSynonyms: string;
}

/** A term open in a form: how it was when the user opened it, and what the form holds now. */
export interface OpenVocabularyTerm {
  /** Null for a term the vocabulary does not have yet. */
  readonly asRead: ContextAgentProjectVocabularyEntry | null;
  readonly draft: VocabularyDraft;
}

export const openVocabularyTerm = (
  entry: ContextAgentProjectVocabularyEntry | null,
): OpenVocabularyTerm => ({
  asRead: entry,
  draft: {
    term: entry?.term ?? "",
    codeTerm: entry?.codeTerm ?? "",
    meaning: entry?.meaning ?? "",
    forbiddenSynonyms: entry?.forbiddenSynonyms.join("\n") ?? "",
  },
});

const sameOpenTerm = (a: OpenVocabularyTerm, b: OpenVocabularyTerm) =>
  a.asRead?.term === b.asRead?.term;

/** The open terms with `entry` as it is now, opened when it was not. */
export const withOpenVocabularyTerm = (
  openTerms: ReadonlyArray<OpenVocabularyTerm>,
  entry: OpenVocabularyTerm,
): ReadonlyArray<OpenVocabularyTerm> =>
  openTerms.some((open) => sameOpenTerm(open, entry))
    ? openTerms.map((open) => (sameOpenTerm(open, entry) ? entry : open))
    : [...openTerms, entry];

export const withoutOpenVocabularyTerm = (
  openTerms: ReadonlyArray<OpenVocabularyTerm>,
  entry: OpenVocabularyTerm,
): ReadonlyArray<OpenVocabularyTerm> => openTerms.filter((open) => !sameOpenTerm(open, entry));

/** What became of an open term that someone else changed after the user opened it. */
export interface VocabularyTermConflict {
  /** The term as it is now; null when the vocabulary no longer has it. */
  readonly current: ContextAgentProjectVocabularyEntry | null;
}

/** Null while nobody else touched the term. */
export function vocabularyTermConflict(
  { asRead }: OpenVocabularyTerm,
  vocabulary: ReadonlyArray<ContextAgentProjectVocabularyEntry>,
): VocabularyTermConflict | null {
  if (asRead === null) return null;
  const current = vocabulary.find(({ term }) => term === asRead.term) ?? null;
  return Equal.equals(current, asRead) ? null : { current };
}

/** A whole term on one line, to show beside a form that holds another text of it. */
export const vocabularyTermLine = (entry: ContextAgentProjectVocabularyEntry): string =>
  [entry.term, entry.codeTerm, entry.meaning, entry.forbiddenSynonyms.join(" / ")]
    .filter(Boolean)
    .join(" · ");

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

const vocabularyEntryOf = (draft: VocabularyDraft): ContextAgentProjectVocabularyEntry => ({
  term: oneLine(draft.term),
  codeTerm: oneLine(draft.codeTerm) || null,
  meaning: oneLine(draft.meaning),
  forbiddenSynonyms: [...new Set(draft.forbiddenSynonyms.split("\n").map(oneLine).filter(Boolean))],
});

/** The limit of the app the form goes over, in words for the user; null when it goes over none. */
export function vocabularyDraftProblem(draft: VocabularyDraft): string | Msg | null {
  const { term, codeTerm, meaning, forbiddenSynonyms } = vocabularyEntryOf(draft);
  const longSynonym = forbiddenSynonyms.find((name) => name.length > VOCABULARY_NAME_LIMIT);
  if (term.length > VOCABULARY_NAME_LIMIT)
    return msg`The term can be at most ${{ limit: VOCABULARY_NAME_LIMIT }} characters long.`;
  if ((codeTerm ?? "").length > VOCABULARY_NAME_LIMIT)
    return msg`The English name can be at most ${{ limit: VOCABULARY_NAME_LIMIT }} characters long.`;
  if (meaning.length > VOCABULARY_MEANING_LIMIT)
    return msg`The meaning can be at most ${{ limit: VOCABULARY_MEANING_LIMIT }} characters long. It has ${{ length: meaning.length }}.`;
  if (longSynonym !== undefined)
    return msg`An expression to avoid can be at most ${{ limit: VOCABULARY_NAME_LIMIT }} characters long. “${{ start: longSynonym.slice(0, 20) }}…” is longer.`;
  return forbiddenSynonyms.length > VOCABULARY_SYNONYM_LIMIT
    ? msg`Keep at most ${{ limit: VOCABULARY_SYNONYM_LIMIT }} expressions to avoid. There are ${{ count: forbiddenSynonyms.length }}.`
    : null;
}

/** The change that saves an open term, or null while it lacks a name or a meaning, or is too long. */
export function vocabularyPutOf({ asRead, draft }: OpenVocabularyTerm) {
  const entry = vocabularyEntryOf(draft);
  return entry.term.length === 0 ||
    entry.meaning.length === 0 ||
    vocabularyDraftProblem(draft) !== null
    ? null
    : ContextAgentProjectVocabularyCommand.cases.Put.make({
        ...entry,
        ...(asRead === null ? {} : { replaces: asRead.term, asRead }),
      });
}
