/**
 * What web and mobile share to show a context-agent project's wiki and glossary.
 *
 * @module client-runtime/contextAgentWiki
 */
import {
  type ContextAgentAppSettings,
  ContextAgentProjectGlossaryCommand,
  type ContextAgentProjectGlossaryEntry,
  type ContextAgentProjectOverlaySummary,
  type ContextAgentProjectQuestion,
  type ContextAgentProjectWikiData,
  type ContextAgentWikiProposal,
} from "@t3tools/contracts/contextAgentSettings";
import {
  ContextAgentWikiConflict,
  type ContextAgentWikiOverlayOrigin,
} from "@t3tools/contracts/contextAgentBoard";
import * as Equal from "effect/Equal";
import { msg, type Msg } from "gt-i18n";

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

/** Every wiki document as one Markdown text. */
export function wikiMarkdown(wiki: ContextAgentProjectWikiData): string {
  return Object.entries(wiki.markdownFiles)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, body]) => `<!-- ${path} -->\n${body.trimEnd()}`)
    .join("\n\n---\n\n");
}

export function questionNeedsAttention({ question }: ContextAgentProjectQuestion): boolean {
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

/** The glossary to show: an app that cannot change it gives only the wiki's own words. */
export const glossaryEntries = (
  wiki: ContextAgentProjectWikiData,
): ReadonlyArray<ContextAgentProjectGlossaryEntry> =>
  wiki.glossary ??
  wiki.glossaryTerms.map(({ domainTerm, codeTerm, meaning, forbiddenSynonyms }) => ({
    term: domainTerm,
    codeTerm,
    meaning,
    forbiddenSynonyms,
  }));

/** How long the app lets a glossary name and a meaning be, and how many words to avoid it keeps. */
const GLOSSARY_NAME_LIMIT = 80;
const GLOSSARY_MEANING_LIMIT = 400;
export const GLOSSARY_SYNONYM_LIMIT = 10;

/** A glossary word as its form holds it, with one word to avoid on each line. */
export interface GlossaryDraft {
  readonly term: string;
  readonly codeTerm: string;
  readonly meaning: string;
  readonly forbiddenSynonyms: string;
}

/** A word open in a form: how it was when the user opened it, and what the form holds now. */
export interface OpenGlossaryWord {
  /** Null for a word the glossary does not have yet. */
  readonly asRead: ContextAgentProjectGlossaryEntry | null;
  readonly draft: GlossaryDraft;
}

export const openGlossaryWord = (
  entry: ContextAgentProjectGlossaryEntry | null,
): OpenGlossaryWord => ({
  asRead: entry,
  draft: {
    term: entry?.term ?? "",
    codeTerm: entry?.codeTerm ?? "",
    meaning: entry?.meaning ?? "",
    forbiddenSynonyms: entry?.forbiddenSynonyms.join("\n") ?? "",
  },
});

const sameOpenWord = (a: OpenGlossaryWord, b: OpenGlossaryWord) =>
  a.asRead?.term === b.asRead?.term;

/** The open words with `word` as it is now, opened when it was not. */
export const withOpenGlossaryWord = (
  openWords: ReadonlyArray<OpenGlossaryWord>,
  word: OpenGlossaryWord,
): ReadonlyArray<OpenGlossaryWord> =>
  openWords.some((open) => sameOpenWord(open, word))
    ? openWords.map((open) => (sameOpenWord(open, word) ? word : open))
    : [...openWords, word];

export const withoutOpenGlossaryWord = (
  openWords: ReadonlyArray<OpenGlossaryWord>,
  word: OpenGlossaryWord,
): ReadonlyArray<OpenGlossaryWord> => openWords.filter((open) => !sameOpenWord(open, word));

/** What became of an open word that someone else changed after the user opened it. */
export interface GlossaryWordConflict {
  /** The word as it is now; null when the glossary no longer has it. */
  readonly current: ContextAgentProjectGlossaryEntry | null;
}

/** Null while nobody else touched the word. */
export function glossaryWordConflict(
  { asRead }: OpenGlossaryWord,
  glossary: ReadonlyArray<ContextAgentProjectGlossaryEntry>,
): GlossaryWordConflict | null {
  if (asRead === null) return null;
  const current = glossary.find(({ term }) => term === asRead.term) ?? null;
  return Equal.equals(current, asRead) ? null : { current };
}

/** A whole word on one line, to show beside a form that holds another text of it. */
export const glossaryWordLine = (entry: ContextAgentProjectGlossaryEntry): string =>
  [entry.term, entry.codeTerm, entry.meaning, entry.forbiddenSynonyms.join(" / ")]
    .filter(Boolean)
    .join(" · ");

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

const glossaryEntryOf = (draft: GlossaryDraft): ContextAgentProjectGlossaryEntry => ({
  term: oneLine(draft.term),
  codeTerm: oneLine(draft.codeTerm) || null,
  meaning: oneLine(draft.meaning),
  forbiddenSynonyms: [...new Set(draft.forbiddenSynonyms.split("\n").map(oneLine).filter(Boolean))],
});

/** The limit of the app the form goes over, in words for the user; null when it goes over none. */
export function glossaryDraftProblem(draft: GlossaryDraft): string | Msg | null {
  const { term, codeTerm, meaning, forbiddenSynonyms } = glossaryEntryOf(draft);
  const longSynonym = forbiddenSynonyms.find((name) => name.length > GLOSSARY_NAME_LIMIT);
  if (term.length > GLOSSARY_NAME_LIMIT)
    return msg`The word can be at most ${{ limit: GLOSSARY_NAME_LIMIT }} characters long.`;
  if ((codeTerm ?? "").length > GLOSSARY_NAME_LIMIT)
    return msg`The code name can be at most ${{ limit: GLOSSARY_NAME_LIMIT }} characters long.`;
  if (meaning.length > GLOSSARY_MEANING_LIMIT)
    return msg`The meaning can be at most ${{ limit: GLOSSARY_MEANING_LIMIT }} characters long. It has ${{ length: meaning.length }}.`;
  if (longSynonym !== undefined)
    return msg`A word to avoid can be at most ${{ limit: GLOSSARY_NAME_LIMIT }} characters long. “${{ start: longSynonym.slice(0, 20) }}…” is longer.`;
  return forbiddenSynonyms.length > GLOSSARY_SYNONYM_LIMIT
    ? msg`Keep at most ${{ limit: GLOSSARY_SYNONYM_LIMIT }} words to avoid. There are ${{ count: forbiddenSynonyms.length }}.`
    : null;
}

/** The change that saves an open word, or null while it lacks a name or a meaning, or is too long. */
export function glossaryPutOf({ asRead, draft }: OpenGlossaryWord) {
  const entry = glossaryEntryOf(draft);
  return entry.term.length === 0 ||
    entry.meaning.length === 0 ||
    glossaryDraftProblem(draft) !== null
    ? null
    : ContextAgentProjectGlossaryCommand.cases.Put.make({
        ...entry,
        ...(asRead === null ? {} : { replaces: asRead.term, asRead }),
      });
}
