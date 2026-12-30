/**
 * What web and mobile share to show a context-agent project's wiki and vocabulary.
 *
 * @module client-runtime/contextAgentWiki
 */
import {
  type ContextAgentEngineSettings,
  type ContextAgentChallengedProvenance,
  ContextAgentProjectVocabularyCommand,
  type ContextAgentProjectOverlaySummary,
  type ContextAgentProjectDomainQuestion,
  type ContextAgentProjectWikiData,
  type ContextAgentVocabularyEntry,
  ContextAgentWikiDraftingState,
  type ContextAgentWikiProposal,
} from "@t3tools/contracts/contextAgentSettings";
import {
  type ContextAgentDomainQuestion,
  ContextAgentWikiConflict,
  type ContextAgentWikiOverlayOrigin,
  type ContextAgentWikiProvenance,
} from "@t3tools/contracts/contextAgentBoard";
import * as Arr from "effect/Array";
import * as Data from "effect/Data";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";
import { type M, mSource, msg, type Msg } from "gt-i18n";

import { QUESTION_RESOLUTION_LABELS } from "./contextAgentBoardPresentation.ts";
import { MEMORY_BATCH_FAILURE_LABELS } from "./contextAgentMemory.ts";

export interface ContextAgentProjectChoice {
  readonly id: string;
  readonly name: string;
  readonly root: string;
}

/** The app's projects, in the order Goals run in, then the others. */
export function contextAgentProjects(
  settings: ContextAgentEngineSettings,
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

function questionNeedsAttention({ question }: ContextAgentProjectDomainQuestion): boolean {
  const resolution = question.answer?.resolution;
  return (
    resolution === undefined ||
    resolution === "reconciling" ||
    resolution === "unapplied_post_merge"
  );
}

export type PendingWikiChange = Data.TaggedEnum<{
  WikiProposal: { readonly id: string; readonly entryCount: number };
  GoalOverlay: {
    readonly id: string;
    readonly conversationTitle: string | null;
    readonly entryCount: number;
  };
}>;
const PendingWikiChange = Data.taggedEnum<PendingWikiChange>();
export const isWikiProposal = PendingWikiChange.$is("WikiProposal");

/**
 * The changes waiting to join the wiki. `proposals` come from the app's jobs, which are read again
 * while one runs, so they hold a proposal before the wiki is read again.
 */
export function pendingWikiChanges(
  wiki: Pick<ContextAgentProjectWikiData, "overlays">,
  proposals: ReadonlyArray<ContextAgentWikiProposal>,
): ReadonlyArray<PendingWikiChange> {
  return [
    ...proposals.map(({ proposalId, entryCount }) =>
      PendingWikiChange.WikiProposal({ id: proposalId, entryCount }),
    ),
    ...wiki.overlays
      .filter(
        ({ origin, status, entryCount }) =>
          origin === "goal" && (status === "draft" || status === "approved") && entryCount > 0,
      )
      .map(({ goalInstanceId, sessionTitle, entryCount }) =>
        PendingWikiChange.GoalOverlay({
          id: goalInstanceId,
          conversationTitle: sessionTitle,
          entryCount,
        }),
      ),
  ];
}

/** Include the Goal's unmerged drafts, labelled separately from promotions. */
export const wikiHistory = (wiki: ContextAgentProjectWikiData) =>
  wiki.overlays.filter(
    ({ promotedRevision, origin, status }) =>
      promotedRevision !== null || (origin === "goal" && status === "discarded"),
  );

const wikiActions = {
  approved: msg("Spec approved"),
  reopened: msg("Spec reopened"),
  promoted: msg("Wiki promotion"),
  discarded: msg("Discarded draft"),
} as const;

const textField = Schema.optionalKey(Schema.String);
const textList = Schema.optionalKey(Schema.Array(Schema.String));
const decodeEntry = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      title: textField,
      summary: textField,
      body: textField,
      problem: textField,
      decision: textField,
      rationale: textField,
      meaning: textField,
      englishName: textField,
      koreanName: textField,
      modulePaths: textList,
      invariants: textList,
      relatedDomainSlugs: textList,
      forbiddenSynonyms: textList,
      rejectedAlternatives: Schema.optionalKey(
        Schema.Array(Schema.Struct({ alternative: Schema.String, reason: Schema.String })),
      ),
      provenance: Schema.optionalKey(Schema.Struct({ quote: textField, memoryNodeId: textField })),
      status: Schema.optionalKey(Schema.Struct({ type: Schema.String, supersededBy: textField })),
      specAnchor: Schema.optionalKey(Schema.Struct({ specRef: Schema.String })),
      question: Schema.optionalKey(
        Schema.Struct({
          question: Schema.String,
          choices: Schema.Array(Schema.Struct({ id: Schema.String, label: Schema.String })),
        }),
      ),
      answer: Schema.optionalKey(
        Schema.NullOr(Schema.Struct({ choiceId: Schema.String, note: textField })),
      ),
    }),
  ),
);

function describeEntry(value: string | null, m: M) {
  if (value === null) return m(msg("No entry"));
  return Option.match(decodeEntry(value), {
    onNone: () => value,
    onSome: (entry) => {
      const choice = entry.question?.choices.find((c) => c.id === entry.answer?.choiceId);
      return (
        [
          entry.title,
          entry.summary,
          entry.body,
          entry.problem,
          entry.decision,
          entry.status?.type === "superseded" ? m(msg("Superseded")) : undefined,
          entry.status?.supersededBy,
          entry.invariants?.join(" · "),
          entry.modulePaths?.join(", "),
          entry.relatedDomainSlugs?.join(", "),
          ...(entry.rejectedAlternatives?.map(({ alternative, reason }) =>
            m(msg`Rejected · ${{ alternative }} · ${{ reason }}`),
          ) ?? []),
          entry.rationale,
          [entry.koreanName, entry.englishName].filter(Boolean).join(" · "),
          entry.meaning,
          entry.forbiddenSynonyms?.join(", "),
          entry.specAnchor?.specRef,
          entry.question?.question,
          choice?.label,
          entry.answer?.note,
          entry.provenance?.quote ? "“" + entry.provenance.quote + "”" : undefined,
          entry.provenance?.memoryNodeId,
        ]
          .filter(Boolean)
          .join("\n") || value
      );
    },
  });
}

export function wikiHistoryText(
  wiki: Pick<ContextAgentProjectWikiData, "history">,
  m: M = mSource,
  formatDate: (iso: string) => string = (iso) => iso,
) {
  if (!wiki.history?.length) return m(msg("No record of the spec at that time."));
  return wiki.history
    .map((event) => {
      const lines = event.entries.map((entry) => {
        const original = entry.dependency ? entry.before : entry.after;
        return [
          entry.dependency ? m(msg`Related rule · ${{ key: entry.key }}`) : entry.key,
          ...(!entry.dependency && entry.before !== null
            ? [m(msg("Before")), describeEntry(entry.before, m)]
            : []),
          m(msg("At the time")),
          describeEntry(original, m),
          ...(original === entry.current
            ? [m(msg("Still current"))]
            : [m(msg("Current wiki")), describeEntry(entry.current, m)]),
        ].join("\n");
      });
      return [
        m(wikiActions[event.action]) +
          " · " +
          formatDate(event.recordedAt) +
          " · Wiki Base " +
          event.baseRevision,
        ...[
          event.statement,
          event.planVersion !== null ? "Plan v" + event.planVersion : undefined,
          event.commits.map((id) => id.slice(0, 10)).join(", "),
        ].filter(Boolean),
        ...lines,
        ...event.assumptions.map(
          (assumption) => m(msg("Agent assumption")) + " · " + describeEntry(assumption, m),
        ),
        ...event.questions.map((question) => describeEntry(question, m)),
      ].join("\n\n");
    })
    .join("\n\n");
}

const WIKI_CHANGE_ORIGIN_LABELS = {
  goal: msg({ context: "where a change to the project wiki came from" })`Goal`,
  wiki_proposal: msg({ context: "where a change to the project wiki came from" })`From memory`,
  user_edit: msg({ context: "where a change to the project wiki came from" })`Edited by you`,
} satisfies Record<ContextAgentWikiOverlayOrigin, string | Msg>;

export const wikiChangeTitle = (
  change: ContextAgentProjectOverlaySummary,
  m: (label: string | Msg) => string,
): string => change.sessionTitle ?? m(WIKI_CHANGE_ORIGIN_LABELS[change.origin]);

export const wikiConflictKey = (conflict: ContextAgentWikiConflict): string =>
  ContextAgentWikiConflict.match(conflict, {
    OverlayOverlap: (c) => `${c.kind}:${c.key}:overlap:${c.otherGoalInstanceId}`,
    BaseChanged: (c) => `${c.kind}:${c.key}:base:${c.changedRevision}`,
  });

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
  const { vocabulary } = wiki;
  const openQuestions = wiki.questions.filter(questionNeedsAttention);
  const challengedByEntry = new Map(
    wiki.challengedProvenance.map((entry) => [entry.memoryNodeId, entry]),
  );
  const challengedOf = ({ memoryNodeId }: ContextAgentWikiProvenance) =>
    memoryNodeId === undefined ? null : (challengedByEntry.get(memoryNodeId) ?? null);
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
    shownVocabulary: vocabulary.filter(({ koreanName, englishName, meaning, forbiddenSynonyms }) =>
      isShown([koreanName, englishName ?? "", meaning, ...forbiddenSynonyms]),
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
export const wikiDraftingLabel = (state: ContextAgentWikiDraftingState): string | Msg =>
  ContextAgentWikiDraftingState.match(state, {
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
        added.vocabularyEntries;
      return proposed === 0
        ? msg`Read ${{ total: clustersProcessed.toLocaleString() }} topics and found nothing new.`
        : msg`Read ${{ total: clustersProcessed.toLocaleString() }} topics and proposed ${{ count: proposed.toLocaleString() }} entries.`;
    },
    Failed: ({ failure }) => MEMORY_BATCH_FAILURE_LABELS[failure],
    Stopped: () => msg("Stopped before anything was proposed."),
  });

export const pendingWikiChangeLabel = (change: PendingWikiChange): string | Msg =>
  PendingWikiChange.$match(change, {
    WikiProposal: ({ entryCount }) =>
      msg`Entries proposed from memory, waiting for your approval: ${{ count: entryCount.toLocaleString() }}`,
    GoalOverlay: ({ id, conversationTitle, entryCount }) =>
      msg`${{ name: conversationTitle?.trim() || id }} · Wiki changes apply after Goal Merge · ${{ count: entryCount.toLocaleString() }}`,
  });

/** How long the app lets a vocabulary name and a meaning be, and how many expressions to avoid it keeps. */
const VOCABULARY_NAME_LIMIT = 80;
const VOCABULARY_MEANING_LIMIT = 400;
export const VOCABULARY_SYNONYM_LIMIT = 10;

/** A vocabulary entry as its form holds it, with one expression to avoid on each line. */
export interface VocabularyDraft {
  readonly koreanName: string;
  readonly englishName: string;
  readonly meaning: string;
  readonly forbiddenSynonyms: string;
}

/** An entry open in a form: how it was when the user opened it, and what the form holds now. */
export interface OpenVocabularyEntry {
  /** Null for an entry the vocabulary does not have yet. */
  readonly asRead: ContextAgentVocabularyEntry | null;
  readonly draft: VocabularyDraft;
}

export const openVocabularyEntry = (
  entry: ContextAgentVocabularyEntry | null,
): OpenVocabularyEntry => ({
  asRead: entry,
  draft: {
    koreanName: entry?.koreanName ?? "",
    englishName: entry?.englishName ?? "",
    meaning: entry?.meaning ?? "",
    forbiddenSynonyms: entry?.forbiddenSynonyms.join("\n") ?? "",
  },
});

const sameOpenEntry = (a: OpenVocabularyEntry, b: OpenVocabularyEntry) =>
  a.asRead?.koreanName === b.asRead?.koreanName;

/** The open entries with `entry` as it is now, opened when it was not. */
export const withOpenVocabularyEntry = (
  openEntries: ReadonlyArray<OpenVocabularyEntry>,
  entry: OpenVocabularyEntry,
): ReadonlyArray<OpenVocabularyEntry> =>
  openEntries.some((open) => sameOpenEntry(open, entry))
    ? openEntries.map((open) => (sameOpenEntry(open, entry) ? entry : open))
    : [...openEntries, entry];

export const withoutOpenVocabularyEntry = (
  openEntries: ReadonlyArray<OpenVocabularyEntry>,
  entry: OpenVocabularyEntry,
): ReadonlyArray<OpenVocabularyEntry> => openEntries.filter((open) => !sameOpenEntry(open, entry));

/** What became of an open entry that someone else changed after the user opened it. */
export interface VocabularyEntryConflict {
  /** The entry as it is now; null when the vocabulary no longer has it. */
  readonly current: ContextAgentVocabularyEntry | null;
}

/** Null while nobody else touched the entry. */
export function vocabularyEntryConflict(
  { asRead }: OpenVocabularyEntry,
  vocabulary: ReadonlyArray<ContextAgentVocabularyEntry>,
): VocabularyEntryConflict | null {
  if (asRead === null) return null;
  const current = vocabulary.find(({ koreanName }) => koreanName === asRead.koreanName) ?? null;
  return Equal.equals(current, asRead) ? null : { current };
}

/** A whole entry on one line, to show beside a form that holds another text of it. */
export const vocabularyEntryLine = (entry: ContextAgentVocabularyEntry): string =>
  [entry.koreanName, entry.englishName, entry.meaning, entry.forbiddenSynonyms.join(" / ")]
    .filter(Boolean)
    .join(" · ");

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

const vocabularyEntryOf = (draft: VocabularyDraft): ContextAgentVocabularyEntry => ({
  koreanName: oneLine(draft.koreanName),
  englishName: oneLine(draft.englishName) || null,
  meaning: oneLine(draft.meaning),
  forbiddenSynonyms: [...new Set(draft.forbiddenSynonyms.split("\n").map(oneLine).filter(Boolean))],
});

/** The limit of the app the form goes over, in words for the user; null when it goes over none. */
export function vocabularyDraftProblem(draft: VocabularyDraft): string | Msg | null {
  const { koreanName, englishName, meaning, forbiddenSynonyms } = vocabularyEntryOf(draft);
  const longSynonym = forbiddenSynonyms.find((name) => name.length > VOCABULARY_NAME_LIMIT);
  if (koreanName.length > VOCABULARY_NAME_LIMIT)
    return msg`The Korean name can be at most ${{ limit: VOCABULARY_NAME_LIMIT }} characters long.`;
  if ((englishName ?? "").length > VOCABULARY_NAME_LIMIT)
    return msg`The English name can be at most ${{ limit: VOCABULARY_NAME_LIMIT }} characters long.`;
  if (meaning.length > VOCABULARY_MEANING_LIMIT)
    return msg`The meaning can be at most ${{ limit: VOCABULARY_MEANING_LIMIT }} characters long. It has ${{ length: meaning.length }}.`;
  if (longSynonym !== undefined)
    return msg`An expression to avoid can be at most ${{ limit: VOCABULARY_NAME_LIMIT }} characters long. “${{ start: longSynonym.slice(0, 20) }}…” is longer.`;
  return forbiddenSynonyms.length > VOCABULARY_SYNONYM_LIMIT
    ? msg`Keep at most ${{ limit: VOCABULARY_SYNONYM_LIMIT }} expressions to avoid. There are ${{ count: forbiddenSynonyms.length }}.`
    : null;
}

/** The change that saves an open entry; null while it lacks a Korean name or a meaning, or is too long. */
export function vocabularyPutOf({ asRead, draft }: OpenVocabularyEntry) {
  const entry = vocabularyEntryOf(draft);
  return entry.koreanName.length === 0 ||
    entry.meaning.length === 0 ||
    vocabularyDraftProblem(draft) !== null
    ? null
    : ContextAgentProjectVocabularyCommand.cases.Save.make({
        ...entry,
        ...(asRead === null ? {} : { replaces: asRead.koreanName, asRead }),
      });
}
