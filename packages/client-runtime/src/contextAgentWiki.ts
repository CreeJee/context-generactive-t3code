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
  ContextAgentWikiConflict,
  type ContextAgentWikiOverlayOrigin,
  type ContextAgentWikiProposal,
} from "@t3tools/contracts";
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
): string => change.sessionTitle ?? m(WIKI_CHANGE_ORIGIN_LABELS[change.origin]);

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
export const GLOSSARY_NAME_LIMIT = 80;
export const GLOSSARY_MEANING_LIMIT = 400;
const GLOSSARY_SYNONYM_LIMIT = 10;

/** A glossary word as its form holds it; the words to avoid are typed with commas between them. */
export interface GlossaryDraft {
  readonly term: string;
  readonly codeTerm: string;
  readonly meaning: string;
  readonly forbiddenSynonyms: string;
}

export const EMPTY_GLOSSARY_DRAFT: GlossaryDraft = {
  term: "",
  codeTerm: "",
  meaning: "",
  forbiddenSynonyms: "",
};

export const glossaryDraftOf = (entry: ContextAgentProjectGlossaryEntry): GlossaryDraft => ({
  term: entry.term,
  codeTerm: entry.codeTerm ?? "",
  meaning: entry.meaning,
  forbiddenSynonyms: entry.forbiddenSynonyms.join(", "),
});

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * The change that saves the form, or null while the app would refuse it: a word needs a name and a
 * meaning, and keeps at most ten words to avoid. `replaces` is the name of the word being edited.
 */
export function glossaryPutOf(draft: GlossaryDraft, replaces: string | null) {
  const term = oneLine(draft.term);
  const codeTerm = oneLine(draft.codeTerm);
  const meaning = oneLine(draft.meaning);
  const forbiddenSynonyms = [
    ...new Set(draft.forbiddenSynonyms.split(",").map(oneLine).filter(Boolean)),
  ];
  const fits =
    term.length > 0 &&
    meaning.length > 0 &&
    meaning.length <= GLOSSARY_MEANING_LIMIT &&
    forbiddenSynonyms.length <= GLOSSARY_SYNONYM_LIMIT &&
    [term, codeTerm, ...forbiddenSynonyms].every((name) => name.length <= GLOSSARY_NAME_LIMIT);
  return fits
    ? ContextAgentProjectGlossaryCommand.cases.Put.make({
        term,
        codeTerm: codeTerm.length === 0 ? null : codeTerm,
        meaning,
        forbiddenSynonyms,
        ...(replaces === null ? {} : { replaces }),
      })
    : null;
}
