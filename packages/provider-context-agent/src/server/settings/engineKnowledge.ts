/**
 * Project-level LLM Wiki, Domain Questions, and Knowledge Base (memory graph + evidence +
 * provenance trace) over the context-agent app's HTTP API, decoded with wire-size caps and
 * graceful `Unsupported` fallback when talking to an older daemon without these routes.
 *
 * @module provider-context-agent/server/settings/engineKnowledge
 */
import {
  type ContextAgentAnswerProjectQuestionResult,
  type ContextAgentAppSettingsError,
  type ContextAgentEditProjectVocabularyResult,
  type ContextAgentKnowledgeJobFailure,
  ContextAgentKnowledgeTrackingState,
  type ContextAgentMemoryEvidenceData,
  ContextAgentMemoryEvidenceResult,
  type ContextAgentMemoryKindFilter,
  ContextAgentMemoryNodeKind,
  type ContextAgentProjectKnowledgeJobCommand,
  ContextAgentProjectKnowledgeJobCommand as ProjectKnowledgeJobCommandUnion,
  type ContextAgentProjectKnowledgeJobsData,
  ContextAgentProjectKnowledgeJobsResult,
  ContextAgentProjectVocabularyCommand,
  type ContextAgentProjectMemoryData,
  ContextAgentProjectMemoryResult,
  type ContextAgentProjectWikiData,
  ContextAgentProjectWikiResult,
  ContextAgentWikiCompileState,
} from "@t3tools/contracts/contextAgentSettings";
import {
  ContextAgentAssumptionRecorder,
  ContextAgentQuestionOrigin,
  ContextAgentQuestionResolution,
  ContextAgentWikiConflict,
  type ContextAgentWikiEntryKind,
  ContextAgentWikiOverlayOrigin,
  ContextAgentWikiOverlayStatus,
  ContextAgentWikiProvenanceSource,
} from "@t3tools/contracts/contextAgentBoard";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import { engineRefusalCode } from "../engineRefusals.ts";
import { JsonTaggedUnion } from "../engineUnion.ts";
import { normalizeAppUrl } from "../status.ts";
import { getAppSettingAnswer, readAppSettingAnswer, settingsError } from "./appSettingsHttp.ts";
import {
  type EngineFailures,
  isRouteMissing,
  readEngineAnswer,
  sendToEngine,
} from "./engineHttp.ts";

const cutTo = (limit: number) => (text: string) =>
  text.length <= limit ? text : `${text.slice(0, limit - 1).trimEnd()}…`;
const cutTitle = cutTo(240);
const cutNote = cutTo(1_200);
const cutBody = cutTo(8_000);
const cutMarkdown = cutTo(24_000);
const cutEvidence = cutTo(8_000);
const count = (value: number) => Math.max(0, Math.trunc(value));

const failures: EngineFailures<ContextAgentAppSettingsError> = {
  unreachable: () => settingsError("unreachable", "The context-agent app did not answer."),
  refused: (message) => settingsError("refused", message),
};

const EngineProvenance = Schema.Struct({
  source: ContextAgentWikiProvenanceSource,
  quote: Schema.String,
  nodeId: Schema.optional(Schema.String),
});

const EngineSpecAnchor = Schema.Struct({
  specKind: Schema.Literals(["e2e", "scenario", "unit"]),
  specRef: Schema.String,
});

const EngineRule = Schema.Struct({
  slug: Schema.String,
  ruleId: Schema.String,
  body: Schema.String,
  provenance: EngineProvenance,
  specAnchor: Schema.optional(EngineSpecAnchor),
});

const EngineDomainPageItem = Schema.Struct({
  value: Schema.Struct({
    slug: Schema.String,
    title: Schema.String,
    summary: Schema.String,
    rules: Schema.Array(EngineRule),
  }),
  fromOverlay: Schema.Boolean,
});

const EngineKnowledgeItem = Schema.Struct({
  value: Schema.Struct({
    slug: Schema.String,
    title: Schema.String,
    summary: Schema.String,
    body: Schema.String,
    provenance: EngineProvenance,
    relatedDomainSlugs: Schema.Array(Schema.String),
  }),
  fromOverlay: Schema.Boolean,
});

const EngineAdrStatus = JsonTaggedUnion({
  accepted: {},
  superseded: { supersededBy: Schema.optional(Schema.String) },
});

const EngineAdrItem = Schema.Struct({
  value: Schema.Struct({
    adrId: Schema.String,
    title: Schema.String,
    status: EngineAdrStatus,
    problem: Schema.String,
    decision: Schema.String,
    rejectedAlternatives: Schema.optional(
      Schema.Array(Schema.Struct({ alternative: Schema.String, reason: Schema.String })),
    ),
    invariants: Schema.Array(Schema.String),
    relatedDomainSlugs: Schema.Array(Schema.String),
    modulePaths: Schema.Array(Schema.String),
  }),
  fromOverlay: Schema.Boolean,
});

const EngineVocabularyItem = Schema.Struct({
  value: Schema.Struct({
    domainTerm: Schema.String,
    codeTerm: Schema.String,
    meaning: Schema.String,
    forbiddenSynonyms: Schema.Array(Schema.String),
    provenance: Schema.optional(EngineProvenance),
  }),
  fromOverlay: Schema.Boolean,
});

const EngineProjectVocabularyEntry = Schema.Struct({
  term: Schema.String,
  codeTerm: Schema.NullOr(Schema.String),
  meaning: Schema.String,
  forbiddenSynonyms: Schema.Array(Schema.String),
});

// Accept legacy 0.11.4 "glossary_term" alongside "vocabulary_term".
const EngineWikiEntryKind = Schema.Literals([
  "domain_page",
  "domain_rule",
  "knowledge_article",
  "adr",
  "vocabulary_term",
  "glossary_term",
]);

const mapWikiEntryKind = (kind: typeof EngineWikiEntryKind.Type): ContextAgentWikiEntryKind =>
  kind === "glossary_term" ? "vocabulary_term" : kind;

const EngineConflict = JsonTaggedUnion({
  overlay_overlap: {
    kind: EngineWikiEntryKind,
    key: Schema.String,
    otherGoalInstanceId: Schema.String,
  },
  base_changed: {
    kind: EngineWikiEntryKind,
    key: Schema.String,
    baseRevisionAtOpen: Schema.Finite,
    changedRevision: Schema.Finite,
  },
});

const EngineOverlaySummary = Schema.Struct({
  goalInstanceId: Schema.String,
  sessionId: Schema.NullOr(Schema.String),
  sessionTitle: Schema.NullOr(Schema.String),
  origin: ContextAgentWikiOverlayOrigin,
  status: ContextAgentWikiOverlayStatus,
  baseRevisionAtOpen: Schema.Finite,
  openedAt: Schema.String,
  promotedRevision: Schema.NullOr(Schema.Finite),
  entryCount: Schema.Finite,
  conflictCount: Schema.Finite,
});

const EngineChallengedProvenance = Schema.Struct({
  nodeId: Schema.String,
  appliedCount: Schema.Finite,
  unconfirmedCount: Schema.Finite,
  latestReason: Schema.NullOr(Schema.String),
  latestChallengingNodeId: Schema.NullOr(Schema.String),
});

const EngineSuggestedGoal = Schema.Struct({
  statement: Schema.String,
  rationale: Schema.String,
});

const EngineQuestionAnswer = Schema.Struct({
  choiceId: Schema.String,
  note: Schema.optional(Schema.String),
  resolution: ContextAgentQuestionResolution,
  suggestedGoal: Schema.optional(EngineSuggestedGoal),
  answeredAt: Schema.String,
  reconciledCardIds: Schema.optional(Schema.Array(Schema.String)),
});

const EngineProjectQuestion = Schema.Struct({
  goalInstanceId: Schema.String,
  sessionId: Schema.NullOr(Schema.String),
  sessionTitle: Schema.NullOr(Schema.String),
  goalStatus: Schema.NullOr(Schema.String),
  savedAt: Schema.String,
  question: Schema.Struct({
    questionId: Schema.String,
    number: Schema.Finite,
    recipientRole: Schema.String,
    origin: ContextAgentQuestionOrigin,
    question: Schema.String,
    context: Schema.String,
    choices: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        label: Schema.String,
        experience: Schema.String,
        buildCost: Schema.String,
      }),
    ),
    defaultChoiceId: Schema.String,
    defaultRationale: Schema.String,
    affectedRuleIds: Schema.Array(Schema.String),
    affectedCardIds: Schema.Array(Schema.String),
    answer: Schema.NullOr(EngineQuestionAnswer),
  }),
});

const EngineProjectAssumption = Schema.Struct({
  goalInstanceId: Schema.String,
  sessionId: Schema.NullOr(Schema.String),
  sessionTitle: Schema.NullOr(Schema.String),
  assumption: Schema.Struct({
    assumptionId: Schema.String,
    summary: Schema.String,
    rationale: Schema.String,
    cardId: Schema.NullOr(Schema.String),
    recordedBy: ContextAgentAssumptionRecorder,
    createdAt: Schema.String,
  }),
});

const EngineBundle = Schema.Struct({
  recipientRole: Schema.String,
  questionIds: Schema.Array(Schema.String),
  copyText: Schema.String,
});

const EngineProjectWikiView = Schema.Struct({
  projectId: Schema.String,
  baseRevision: Schema.Finite,
  selectedGoalInstanceId: Schema.NullOr(Schema.String),
  overlayStatus: Schema.NullOr(ContextAgentWikiOverlayStatus),
  view: Schema.Struct({
    domainPages: Schema.Array(Schema.Unknown),
    knowledgeArticles: Schema.Array(Schema.Unknown),
    adrs: Schema.Array(Schema.Unknown),
    vocabularyTerms: Schema.optional(Schema.Array(Schema.Unknown)),
    glossaryTerms: Schema.optional(Schema.Array(Schema.Unknown)),
  }),
  vocabulary: Schema.optional(Schema.Array(EngineProjectVocabularyEntry)),
  glossary: Schema.optional(Schema.Array(EngineProjectVocabularyEntry)),
  diff: Schema.NullOr(Schema.Struct({ summaryMarkdown: Schema.String })),
  conflicts: Schema.Array(Schema.Unknown),
  overlays: Schema.Array(Schema.Unknown),
  challengedProvenance: Schema.optional(Schema.Array(Schema.Unknown)),
  questions: Schema.Array(Schema.Unknown),
  assumptions: Schema.Array(Schema.Unknown),
  openBundles: Schema.Array(Schema.Unknown),
  openAllCopyText: Schema.String,
  markdownFiles: Schema.Record(Schema.String, Schema.String),
});

const decodeDomainPage = Schema.decodeUnknownOption(EngineDomainPageItem);
const decodeKnowledge = Schema.decodeUnknownOption(EngineKnowledgeItem);
const decodeAdr = Schema.decodeUnknownOption(EngineAdrItem);
const decodeVocabularyItem = Schema.decodeUnknownOption(EngineVocabularyItem);
const decodeConflict = Schema.decodeUnknownOption(EngineConflict);
const decodeOverlay = Schema.decodeUnknownOption(EngineOverlaySummary);
const decodeChallenged = Schema.decodeUnknownOption(EngineChallengedProvenance);
const decodeQuestion = Schema.decodeUnknownOption(EngineProjectQuestion);
const decodeAssumption = Schema.decodeUnknownOption(EngineProjectAssumption);
const decodeBundle = Schema.decodeUnknownOption(EngineBundle);

const mapProvenance = (provenance: typeof EngineProvenance.Type) => ({
  source: provenance.source,
  quote: cutNote(provenance.quote),
  ...(provenance.nodeId === undefined ? {} : { nodeId: provenance.nodeId }),
});

/** The overlays a client is told of; the ones still open come first, so a long history never hides them. */
const OVERLAY_LIMIT = 50;
const openOverlaysFirst = (overlays: ReadonlyArray<typeof EngineOverlaySummary.Type>) => {
  const isOpen = ({ status }: typeof EngineOverlaySummary.Type) =>
    status === "draft" || status === "approved";
  return [...overlays.filter(isOpen), ...overlays.filter((overlay) => !isOpen(overlay))];
};

const toProjectWikiData = (raw: typeof EngineProjectWikiView.Type): ContextAgentProjectWikiData => {
  const markdownEntries = Object.entries(raw.markdownFiles).slice(0, 40);
  const markdownFiles: Record<string, string> = {};
  for (const [key, value] of markdownEntries) {
    markdownFiles[cutTitle(key)] = cutMarkdown(value);
  }
  return {
    projectId: raw.projectId,
    baseRevision: count(raw.baseRevision),
    selectedGoalInstanceId: raw.selectedGoalInstanceId,
    overlayStatus: raw.overlayStatus,
    domainPages: raw.view.domainPages.flatMap((item) =>
      Option.toArray(
        Option.map(decodeDomainPage(item), ({ value, fromOverlay }) => ({
          slug: value.slug,
          title: cutTitle(value.title),
          summary: cutNote(value.summary),
          rules: value.rules.map((rule) => ({
            slug: rule.slug,
            ruleId: rule.ruleId,
            body: cutNote(rule.body),
            provenance: mapProvenance(rule.provenance),
            specAnchor:
              rule.specAnchor === undefined
                ? null
                : {
                    specKind: rule.specAnchor.specKind,
                    specRef: cutTitle(rule.specAnchor.specRef),
                  },
          })),
          fromOverlay,
        })),
      ),
    ),
    knowledgeArticles: raw.view.knowledgeArticles.flatMap((item) =>
      Option.toArray(
        Option.map(decodeKnowledge(item), ({ value, fromOverlay }) => ({
          slug: value.slug,
          title: cutTitle(value.title),
          summary: cutNote(value.summary),
          body: cutBody(value.body),
          provenance: mapProvenance(value.provenance),
          relatedDomainSlugs: value.relatedDomainSlugs.slice(0, 20).map(cutTitle),
          fromOverlay,
        })),
      ),
    ),
    adrs: raw.view.adrs.flatMap((item) =>
      Option.toArray(
        Option.map(decodeAdr(item), ({ value, fromOverlay }) => {
          const status = EngineAdrStatus.match(value.status, {
            accepted: () => ({ status: "accepted" as const, supersededBy: null }),
            superseded: ({ supersededBy }) => ({
              status: "superseded" as const,
              supersededBy: supersededBy === undefined ? null : cutTitle(supersededBy),
            }),
          });
          return {
            adrId: value.adrId,
            title: cutTitle(value.title),
            ...status,
            problem: cutNote(value.problem),
            decision: cutNote(value.decision),
            ...(value.rejectedAlternatives === undefined
              ? {}
              : {
                  rejectedAlternatives: value.rejectedAlternatives.slice(0, 20).map((alt) => ({
                    alternative: cutTitle(alt.alternative),
                    reason: cutNote(alt.reason),
                  })),
                }),
            invariants: value.invariants.slice(0, 20).map(cutNote),
            relatedDomainSlugs: value.relatedDomainSlugs.slice(0, 20).map(cutTitle),
            modulePaths: value.modulePaths.slice(0, 30).map(cutTitle),
            fromOverlay,
          };
        }),
      ),
    ),
    vocabularyTerms: (raw.view.vocabularyTerms ?? raw.view.glossaryTerms ?? []).flatMap((item) =>
      Option.toArray(
        Option.map(decodeVocabularyItem(item), ({ value, fromOverlay }) => ({
          domainTerm: cutTitle(value.domainTerm),
          codeTerm: cutTitle(value.codeTerm),
          meaning: cutNote(value.meaning),
          forbiddenSynonyms: value.forbiddenSynonyms.slice(0, 20).map(cutTitle),
          ...(value.provenance === undefined
            ? {}
            : { provenance: mapProvenance(value.provenance) }),
          fromOverlay,
        })),
      ),
    ),
    // Whole terms: a change names the term as it was read, and saving writes all of it back.
    vocabulary: raw.vocabulary ?? raw.glossary ?? null,
    diffSummaryMarkdown: raw.diff === null ? "" : cutMarkdown(raw.diff.summaryMarkdown),
    conflicts: raw.conflicts.flatMap((item) =>
      Option.toArray(
        Option.map(decodeConflict(item), (conflict) =>
          EngineConflict.match(conflict, {
            overlay_overlap: ({ kind, key, otherGoalInstanceId }) =>
              ContextAgentWikiConflict.cases.OverlayOverlap.make({
                kind: mapWikiEntryKind(kind),
                key: cutTitle(key),
                otherGoalInstanceId,
              }),
            base_changed: ({ kind, key, baseRevisionAtOpen, changedRevision }) =>
              ContextAgentWikiConflict.cases.BaseChanged.make({
                kind: mapWikiEntryKind(kind),
                key: cutTitle(key),
                baseRevisionAtOpen: count(baseRevisionAtOpen),
                changedRevision: count(changedRevision),
              }),
          }),
        ),
      ),
    ),
    overlays: openOverlaysFirst(raw.overlays.flatMap((item) => Option.toArray(decodeOverlay(item))))
      .slice(0, OVERLAY_LIMIT)
      .map((overlay) => ({
        goalInstanceId: overlay.goalInstanceId,
        sessionId: overlay.sessionId,
        sessionTitle: overlay.sessionTitle === null ? null : cutTitle(overlay.sessionTitle),
        ...(overlay.origin === "user_edit"
          ? { origin: "wiki_proposal" as const, editedByUser: true }
          : { origin: overlay.origin }),
        status: overlay.status,
        baseRevisionAtOpen: count(overlay.baseRevisionAtOpen),
        openedAt: overlay.openedAt,
        promotedRevision:
          overlay.promotedRevision === null ? null : count(overlay.promotedRevision),
        entryCount: count(overlay.entryCount),
        conflictCount: count(overlay.conflictCount),
      })),
    challengedProvenance: (raw.challengedProvenance ?? []).slice(0, 100).flatMap((item) =>
      Option.toArray(
        Option.map(decodeChallenged(item), (entry) => ({
          nodeId: entry.nodeId,
          appliedCount: count(entry.appliedCount),
          unconfirmedCount: count(entry.unconfirmedCount),
          latestReason: entry.latestReason === null ? null : cutNote(entry.latestReason),
          latestChallengingNodeId: entry.latestChallengingNodeId,
        })),
      ),
    ),
    questions: raw.questions.slice(0, 120).flatMap((item) =>
      Option.toArray(
        Option.map(decodeQuestion(item), (entry) => ({
          goalInstanceId: entry.goalInstanceId,
          sessionId: entry.sessionId,
          sessionTitle: entry.sessionTitle === null ? null : cutTitle(entry.sessionTitle),
          goalStatus: entry.goalStatus,
          savedAt: entry.savedAt,
          question: {
            questionId: entry.question.questionId,
            number: count(entry.question.number),
            recipientRole: cutTitle(entry.question.recipientRole),
            origin: entry.question.origin,
            question: cutNote(entry.question.question),
            context: cutNote(entry.question.context),
            choices: entry.question.choices.slice(0, 10).map((choice) => ({
              id: choice.id,
              label: cutTitle(choice.label),
              experience: cutNote(choice.experience),
              buildCost: cutTitle(choice.buildCost),
            })),
            defaultChoiceId: entry.question.defaultChoiceId,
            defaultRationale: cutNote(entry.question.defaultRationale),
            affectedRuleIds: entry.question.affectedRuleIds.slice(0, 30),
            affectedCardIds: entry.question.affectedCardIds.slice(0, 30),
            answer:
              entry.question.answer === null
                ? null
                : {
                    choiceId: entry.question.answer.choiceId,
                    note:
                      entry.question.answer.note === undefined
                        ? null
                        : cutNote(entry.question.answer.note),
                    resolution: entry.question.answer.resolution,
                    suggestedGoal:
                      entry.question.answer.suggestedGoal === undefined
                        ? null
                        : {
                            statement: cutNote(entry.question.answer.suggestedGoal.statement),
                            rationale: cutNote(entry.question.answer.suggestedGoal.rationale),
                          },
                    answeredAt: entry.question.answer.answeredAt,
                  },
          },
        })),
      ),
    ),
    assumptions: raw.assumptions.slice(0, 120).flatMap((item) =>
      Option.toArray(
        Option.map(decodeAssumption(item), (entry) => ({
          goalInstanceId: entry.goalInstanceId,
          sessionId: entry.sessionId,
          sessionTitle: entry.sessionTitle === null ? null : cutTitle(entry.sessionTitle),
          assumption: {
            assumptionId: entry.assumption.assumptionId,
            summary: cutNote(entry.assumption.summary),
            rationale: cutNote(entry.assumption.rationale),
            cardId: entry.assumption.cardId,
            recordedBy: entry.assumption.recordedBy,
            createdAt: entry.assumption.createdAt,
          },
        })),
      ),
    ),
    openBundles: raw.openBundles.slice(0, 20).flatMap((item) =>
      Option.toArray(
        Option.map(decodeBundle(item), (bundle) => ({
          recipientRole: cutTitle(bundle.recipientRole),
          questionIds: bundle.questionIds.slice(0, 100),
          copyText: cutMarkdown(bundle.copyText),
        })),
      ),
    ),
    openAllCopyText: cutMarkdown(raw.openAllCopyText),
    markdownFiles,
  };
};

export const readProjectWiki = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  input: { readonly projectId: string; readonly goalInstanceId?: string | undefined },
): Effect.Effect<ContextAgentProjectWikiResult, ContextAgentAppSettingsError> => {
  const params = new URLSearchParams();
  if (input.goalInstanceId !== undefined && input.goalInstanceId.length > 0) {
    params.set("goalInstanceId", input.goalInstanceId);
  }
  const suffix = params.size > 0 ? `?${params.toString()}` : "";
  const path = `/api/projects/${encodeURIComponent(input.projectId)}/wiki${suffix}`;
  return Effect.gen(function* () {
    const answer = yield* getAppSettingAnswer(httpClient, appUrl, path);
    if (isRouteMissing(answer)) {
      return ContextAgentProjectWikiResult.cases.Unsupported.make({});
    }
    const raw = yield* readAppSettingAnswer(EngineProjectWikiView)(answer);
    return ContextAgentProjectWikiResult.cases.Available.make({ wiki: toProjectWikiData(raw) });
  });
};

const EngineVocabularyCommand = JsonTaggedUnion({
  put: {
    ...EngineProjectVocabularyEntry.fields,
    replaces: Schema.optionalKey(Schema.String),
    asRead: Schema.optionalKey(EngineProjectVocabularyEntry),
  },
  remove: { term: Schema.String, asRead: Schema.optionalKey(EngineProjectVocabularyEntry) },
});
const encodeVocabularyCommand = Schema.encodeEffect(EngineVocabularyCommand);

export const editProjectVocabulary = Effect.fn("EngineKnowledge.editProjectVocabulary")(function* (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  input: { readonly projectId: string; readonly command: ContextAgentProjectVocabularyCommand },
): Effect.fn.Return<ContextAgentEditProjectVocabularyResult, ContextAgentAppSettingsError> {
  const encoded = yield* encodeVocabularyCommand(
    ContextAgentProjectVocabularyCommand.match(input.command, {
      Put: ({ _tag: _, ...word }) => EngineVocabularyCommand.cases.put.make(word),
      Remove: ({ _tag: _, ...word }) => EngineVocabularyCommand.cases.remove.make(word),
    }),
  ).pipe(
    Effect.mapError(() => settingsError("refused", "Could not encode the vocabulary change.")),
  );
  const postVocabulary = (segment: "vocabulary" | "glossary") =>
    sendToEngine(
      httpClient,
      HttpClientRequest.bodyJsonUnsafe(
        HttpClientRequest.post(
          `${normalizeAppUrl(appUrl)}/api/projects/${encodeURIComponent(input.projectId)}/${segment}`,
        ),
        encoded,
      ),
      failures,
    );
  const firstAnswer = yield* postVocabulary("vocabulary");
  const answer = isRouteMissing(firstAnswer) ? yield* postVocabulary("glossary") : firstAnswer;
  if (isRouteMissing(answer)) {
    return yield* settingsError(
      "refused",
      "Update and restart the context-agent app to change the vocabulary.",
    );
  }
  const raw = yield* readEngineAnswer(Schema.Array(EngineProjectVocabularyEntry), failures)(answer);
  return { vocabulary: raw };
});

const EngineMemoryItem = Schema.Struct({
  nodeId: Schema.String,
  projectId: Schema.String,
  projectName: Schema.String,
  fromOtherProject: Schema.Boolean,
  sessionId: Schema.NullOr(Schema.String),
  sessionTitle: Schema.NullOr(Schema.String),
  kind: ContextAgentMemoryNodeKind,
  isNote: Schema.Boolean,
  createdAt: Schema.String,
  snippet: Schema.String,
  matchedSpan: Schema.NullOr(Schema.Struct({ offset: Schema.Finite, length: Schema.Finite })),
  score: Schema.NullOr(Schema.Finite),
  latest: Schema.Literals(["unchanged", "superseded", "branched"]),
  supersededBy: Schema.Array(Schema.String),
  unconfirmedChallenges: Schema.Array(Schema.String),
  topics: Schema.Array(Schema.String),
});

const EngineTopicSummary = Schema.Struct({
  topicId: Schema.String,
  label: Schema.String,
  linkedCount: Schema.Finite,
});

const EngineProjectMemoryView = Schema.Struct({
  projectId: Schema.String,
  query: Schema.String,
  mode: Schema.Literals(["search", "browse"]),
  counts: Schema.Struct({
    totalNodes: Schema.Finite,
    topicCount: Schema.Finite,
    noteCount: Schema.Finite,
    planCount: Schema.optional(Schema.Finite),
    challengedCount: Schema.Finite,
  }),
  topTopics: Schema.optional(Schema.Array(Schema.Unknown)),
  activeTopic: Schema.optional(Schema.NullOr(Schema.String)),
  hasMore: Schema.optional(Schema.Boolean),
  nextBeforeSeq: Schema.optional(Schema.NullOr(Schema.Finite)),
  items: Schema.Array(Schema.Unknown),
});

const decodeMemoryItem = Schema.decodeUnknownOption(EngineMemoryItem);
const decodeTopicSummary = Schema.decodeUnknownOption(EngineTopicSummary);

const toProjectMemoryData = (
  raw: typeof EngineProjectMemoryView.Type,
): ContextAgentProjectMemoryData => ({
  projectId: raw.projectId,
  query: cutTitle(raw.query),
  mode: raw.mode,
  counts: {
    totalNodes: count(raw.counts.totalNodes),
    topicCount: count(raw.counts.topicCount),
    noteCount: count(raw.counts.noteCount),
    planCount: count(raw.counts.planCount ?? 0),
    challengedCount: count(raw.counts.challengedCount),
  },
  topTopics: (raw.topTopics ?? []).slice(0, 24).flatMap((item) =>
    Option.toArray(
      Option.map(decodeTopicSummary(item), (entry) => ({
        topicId: entry.topicId,
        label: cutTitle(entry.label),
        linkedCount: count(entry.linkedCount),
      })),
    ),
  ),
  activeTopic:
    raw.activeTopic === undefined || raw.activeTopic === null ? null : cutTitle(raw.activeTopic),
  hasMore: raw.hasMore ?? false,
  nextBeforeSeq:
    raw.nextBeforeSeq === undefined || raw.nextBeforeSeq === null ? null : count(raw.nextBeforeSeq),
  items: raw.items.slice(0, 80).flatMap((item) =>
    Option.toArray(
      Option.map(decodeMemoryItem(item), (entry) => ({
        nodeId: entry.nodeId,
        projectId: entry.projectId,
        projectName: cutTitle(entry.projectName),
        fromOtherProject: entry.fromOtherProject,
        sessionId: entry.sessionId,
        sessionTitle: entry.sessionTitle === null ? null : cutTitle(entry.sessionTitle),
        kind: entry.kind,
        isNote: entry.isNote,
        createdAt: entry.createdAt,
        snippet: cutNote(entry.snippet),
        matchedSpan:
          entry.matchedSpan === null
            ? null
            : { offset: count(entry.matchedSpan.offset), length: count(entry.matchedSpan.length) },
        score: entry.score,
        latest: entry.latest,
        supersededBy: entry.supersededBy.slice(0, 20),
        unconfirmedChallenges: entry.unconfirmedChallenges.slice(0, 20),
        topics: entry.topics.slice(0, 10).map(cutTitle),
      })),
    ),
  ),
});

const memoryPathFor = (input: {
  readonly projectId: string;
  readonly query?: string | undefined;
  readonly kind?: ContextAgentMemoryKindFilter | undefined;
  readonly topic?: string | undefined;
  readonly beforeSeq?: number | undefined;
  readonly crossProject?: boolean | undefined;
  readonly challengedOnly?: boolean | undefined;
  readonly limit?: number | undefined;
}) => {
  const params = new URLSearchParams();
  if (input.query !== undefined && input.query.trim().length > 0) {
    params.set("q", input.query.trim());
  }
  if (input.kind !== undefined) params.set("kind", input.kind);
  if (input.topic !== undefined && input.topic.trim().length > 0) {
    params.set("topic", input.topic.trim());
  }
  if (input.beforeSeq !== undefined && Number.isFinite(input.beforeSeq)) {
    params.set("beforeSeq", String(Math.max(1, Math.trunc(input.beforeSeq))));
  }
  if (input.crossProject) params.set("crossProject", "1");
  if (input.challengedOnly) params.set("challengedOnly", "1");
  if (input.limit !== undefined) params.set("limit", String(Math.max(1, Math.trunc(input.limit))));
  const suffix = params.size > 0 ? `?${params.toString()}` : "";
  return `/api/projects/${encodeURIComponent(input.projectId)}/memory${suffix}`;
};

export const searchProjectMemory = Effect.fn("EngineKnowledge.searchProjectMemory")(function* (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  input: {
    readonly projectId: string;
    readonly query?: string | undefined;
    readonly kind?: ContextAgentMemoryKindFilter | undefined;
    readonly topic?: string | undefined;
    readonly beforeSeq?: number | undefined;
    readonly crossProject?: boolean | undefined;
    readonly challengedOnly?: boolean | undefined;
    readonly limit?: number | undefined;
  },
): Effect.fn.Return<ContextAgentProjectMemoryResult, ContextAgentAppSettingsError> {
  let answer = yield* getAppSettingAnswer(httpClient, appUrl, memoryPathFor(input));
  if (isRouteMissing(answer)) {
    return ContextAgentProjectMemoryResult.cases.Unsupported.make({});
  }
  if (answer.status === 400 && input.kind === "curated") {
    answer = yield* getAppSettingAnswer(
      httpClient,
      appUrl,
      memoryPathFor({ ...input, kind: "note" }),
    );
    if (isRouteMissing(answer)) {
      return ContextAgentProjectMemoryResult.cases.Unsupported.make({});
    }
  }
  const raw = yield* readAppSettingAnswer(EngineProjectMemoryView)(answer);
  return ContextAgentProjectMemoryResult.cases.Available.make({
    memory: toProjectMemoryData(raw),
  });
});

const EngineExcerpt = Schema.Struct({
  id: Schema.String,
  kind: ContextAgentMemoryNodeKind,
  projectId: Schema.String,
  sessionId: Schema.NullOr(Schema.String),
  recordedAt: Schema.String,
  text: Schema.String,
  nextOffset: Schema.NullOr(Schema.Finite),
  length: Schema.Finite,
});

const EngineTraceNode = Schema.Struct({
  id: Schema.String,
  kind: ContextAgentMemoryNodeKind,
  projectId: Schema.String,
  createdAt: Schema.String,
  snippet: Schema.String,
});

const EngineMemoryNodeDetail = Schema.Struct({
  nodeId: Schema.String,
  kind: ContextAgentMemoryNodeKind,
  createdAt: Schema.String,
  projectId: Schema.String,
  sessionId: Schema.NullOr(Schema.String),
  text: Schema.String,
  offset: Schema.Finite,
  endOffset: Schema.Finite,
  totalChars: Schema.Finite,
  hasMore: Schema.Boolean,
  nextOffset: Schema.NullOr(Schema.Finite),
  assessment: Schema.Literals([
    "untraced",
    "recorded_change",
    "context_changed",
    "unresolved",
    "no_recorded_change",
  ]),
  hasUnconfirmedChanges: Schema.Boolean,
  provenanceScopeLimited: Schema.Boolean,
  provenance: Schema.Array(EngineExcerpt),
  changes: Schema.Array(
    Schema.Struct({
      source: EngineExcerpt,
      targetId: Schema.String,
      relation: Schema.Literals(["corrects", "retracts"]),
      status: Schema.Literals(["applied", "unconfirmed"]),
    }),
  ),
  trace: Schema.Struct({
    chain: Schema.Array(EngineTraceNode),
    challengedBy: Schema.Array(
      Schema.Struct({
        ...EngineTraceNode.fields,
        relation: Schema.Literals(["corrects", "retracts"]),
        target: Schema.String,
        reason: Schema.NullOr(Schema.String),
      }),
    ),
    unconfirmed: Schema.Array(
      Schema.Struct({
        ...EngineTraceNode.fields,
        possibleRelation: Schema.Literals(["corrects", "retracts"]),
        target: Schema.String,
        reason: Schema.NullOr(Schema.String),
      }),
    ),
  }),
});

const mapExcerpt = (excerpt: typeof EngineExcerpt.Type) => ({
  id: excerpt.id,
  kind: excerpt.kind,
  projectId: excerpt.projectId,
  sessionId: excerpt.sessionId,
  recordedAt: excerpt.recordedAt,
  text: cutNote(excerpt.text),
  nextOffset: excerpt.nextOffset === null ? null : count(excerpt.nextOffset),
  length: count(excerpt.length),
});

const mapTraceNode = (node: typeof EngineTraceNode.Type) => ({
  id: node.id,
  kind: node.kind,
  projectId: node.projectId,
  createdAt: node.createdAt,
  snippet: cutNote(node.snippet),
});

const toMemoryEvidenceData = (
  raw: typeof EngineMemoryNodeDetail.Type,
): ContextAgentMemoryEvidenceData => ({
  nodeId: raw.nodeId,
  kind: raw.kind,
  createdAt: raw.createdAt,
  projectId: raw.projectId,
  sessionId: raw.sessionId,
  text: cutEvidence(raw.text),
  offset: count(raw.offset),
  endOffset: count(raw.endOffset),
  totalChars: count(raw.totalChars),
  hasMore: raw.hasMore,
  nextOffset: raw.nextOffset === null ? null : count(raw.nextOffset),
  assessment: raw.assessment,
  hasUnconfirmedChanges: raw.hasUnconfirmedChanges,
  provenanceScopeLimited: raw.provenanceScopeLimited,
  provenance: raw.provenance.slice(0, 10).map(mapExcerpt),
  changes: raw.changes.slice(0, 20).map((change) => ({
    source: mapExcerpt(change.source),
    targetId: change.targetId,
    relation: change.relation,
    status: change.status,
  })),
  trace: {
    chain: raw.trace.chain.slice(0, 20).map(mapTraceNode),
    challengedBy: raw.trace.challengedBy.slice(0, 20).map((entry) => ({
      ...mapTraceNode(entry),
      relation: entry.relation,
      target: entry.target,
      reason: entry.reason === null ? null : cutNote(entry.reason),
    })),
    unconfirmed: raw.trace.unconfirmed.slice(0, 20).map((entry) => ({
      ...mapTraceNode(entry),
      possibleRelation: entry.possibleRelation,
      target: entry.target,
      reason: entry.reason === null ? null : cutNote(entry.reason),
    })),
  },
});

export const readMemoryEvidence = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  input: {
    readonly projectId: string;
    readonly nodeId: string;
    readonly offset?: number | undefined;
    readonly crossProject?: boolean | undefined;
  },
): Effect.Effect<ContextAgentMemoryEvidenceResult, ContextAgentAppSettingsError> => {
  const params = new URLSearchParams();
  if (input.offset !== undefined)
    params.set("offset", String(Math.max(0, Math.trunc(input.offset))));
  if (input.crossProject) params.set("crossProject", "1");
  const suffix = params.size > 0 ? `?${params.toString()}` : "";
  const path = `/api/projects/${encodeURIComponent(input.projectId)}/memory/${encodeURIComponent(input.nodeId)}${suffix}`;
  return Effect.gen(function* () {
    const answer = yield* getAppSettingAnswer(httpClient, appUrl, path);
    if (isRouteMissing(answer)) {
      return ContextAgentMemoryEvidenceResult.cases.Unsupported.make({});
    }
    if (
      answer.status === 404 &&
      Option.contains(engineRefusalCode(answer.body), "memory_node_not_found")
    ) {
      return ContextAgentMemoryEvidenceResult.cases.NotFound.make({});
    }
    const raw = yield* readAppSettingAnswer(EngineMemoryNodeDetail)(answer);
    return ContextAgentMemoryEvidenceResult.cases.Available.make({
      detail: toMemoryEvidenceData(raw),
    });
  });
};

export const answerProjectQuestion = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  input: {
    readonly sessionId: string;
    readonly questionId: string;
    readonly choiceId: string;
    readonly note?: string | undefined;
  },
): Effect.Effect<ContextAgentAnswerProjectQuestionResult, ContextAgentAppSettingsError> => {
  const request = HttpClientRequest.post(
    `${normalizeAppUrl(appUrl)}/api/sessions/${encodeURIComponent(input.sessionId)}/questions/${encodeURIComponent(input.questionId)}`,
  );
  const body =
    input.note === undefined
      ? { choiceId: input.choiceId }
      : { choiceId: input.choiceId, note: input.note };
  return sendToEngine(httpClient, HttpClientRequest.bodyJsonUnsafe(request, body), failures).pipe(
    Effect.flatMap(readEngineAnswer(EngineQuestionAnswer, failures)),
    Effect.map((answer) => ({
      resolution: answer.resolution,
      reconcilingCardIds: answer.reconciledCardIds ?? [],
      suggestedGoal:
        answer.suggestedGoal === undefined
          ? null
          : {
              statement: cutNote(answer.suggestedGoal.statement),
              rationale: cutNote(answer.suggestedGoal.rationale),
            },
    })),
  );
};

const knowledgeJobFailureMap: Readonly<Record<string, ContextAgentKnowledgeJobFailure>> = {
  storage: "storage",
  embedding: "embedding",
  model_unavailable: "modelUnavailable",
  model_unreachable: "modelUnreachable",
  internal: "internal",
};
const toJobFailure = (reason: string): ContextAgentKnowledgeJobFailure =>
  knowledgeJobFailureMap[reason] ?? "other";

const EngineTrackingState = JsonTaggedUnion({
  idle: {},
  running: {
    startedAt: Schema.String,
    phase: Schema.Literals(["indexing", "interpreting"]),
    done: Schema.Finite,
    total: Schema.Finite,
    topicsAdded: Schema.Finite,
    correctionsAdded: Schema.Finite,
    failedInRun: Schema.Finite,
  },
  completed: {
    startedAt: Schema.String,
    completedAt: Schema.String,
    processed: Schema.Finite,
    topicsAdded: Schema.Finite,
    correctionsAdded: Schema.Finite,
    failedInRun: Schema.Finite,
  },
  failed: {
    reason: Schema.String,
    at: Schema.String,
    processed: Schema.Finite,
  },
  stopped: {
    at: Schema.String,
    processed: Schema.Finite,
  },
});

const EngineWikiCompileState = JsonTaggedUnion({
  idle: {},
  running: {
    startedAt: Schema.String,
    phase: Schema.Literals(["gathering", "proposing", "saving_proposal"]),
    clustersDone: Schema.Finite,
    clustersTotal: Schema.Finite,
    entriesPrepared: Schema.Finite,
  },
  completed: {
    startedAt: Schema.String,
    completedAt: Schema.String,
    clustersProcessed: Schema.Finite,
    added: Schema.Struct({
      domainPages: Schema.Finite,
      domainRules: Schema.Finite,
      knowledgeArticles: Schema.Finite,
      adrs: Schema.Finite,
      vocabularyTerms: Schema.optional(Schema.Finite),
      glossaryTerms: Schema.optional(Schema.Finite),
    }),
    skippedImpure: Schema.Finite,
    skippedWithoutUserStatement: Schema.Finite,
    skippedNonReusableKnowledge: Schema.Finite,
  },
  failed: {
    reason: Schema.String,
    at: Schema.String,
  },
  stopped: {
    at: Schema.String,
  },
});

const EngineProjectKnowledgeJobsView = Schema.Struct({
  projectId: Schema.String,
  coverage: Schema.Struct({
    eligibleStatements: Schema.Finite,
    trackedStatements: Schema.Finite,
    pendingStatements: Schema.Finite,
    unqueuedStatements: Schema.Finite,
    failedStatements: Schema.Finite,
    unembeddedNodes: Schema.Finite,
  }),
  tracking: EngineTrackingState,
  wikiCompilation: EngineWikiCompileState,
  pendingWikiProposals: Schema.Array(
    Schema.Struct({
      proposalId: Schema.String,
      openedAt: Schema.String,
      entryCount: Schema.Finite,
    }),
  ),
});

const EngineKnowledgeJobCommand = JsonTaggedUnion({
  start_tracking: { retryFailed: Schema.optional(Schema.Boolean) },
  stop_tracking: {},
  start_wiki: {},
  stop_wiki: {},
  approve_wiki_proposal: { proposalId: Schema.String },
  discard_wiki_proposal: { proposalId: Schema.String },
});
const encodeKnowledgeJobCommand = Schema.encodeEffect(EngineKnowledgeJobCommand);

const toKnowledgeJobsData = (
  raw: typeof EngineProjectKnowledgeJobsView.Type,
): ContextAgentProjectKnowledgeJobsData => ({
  projectId: raw.projectId,
  coverage: {
    eligibleStatements: count(raw.coverage.eligibleStatements),
    trackedStatements: count(raw.coverage.trackedStatements),
    pendingStatements: count(raw.coverage.pendingStatements),
    unqueuedStatements: count(raw.coverage.unqueuedStatements),
    failedStatements: count(raw.coverage.failedStatements),
    unembeddedNodes: count(raw.coverage.unembeddedNodes),
  },
  tracking: EngineTrackingState.match(raw.tracking, {
    idle: () => ContextAgentKnowledgeTrackingState.cases.Idle.make({}),
    running: (state) =>
      ContextAgentKnowledgeTrackingState.cases.Running.make({
        startedAt: state.startedAt,
        phase: state.phase,
        done: count(state.done),
        total: count(state.total),
        topicsAdded: count(state.topicsAdded),
        correctionsAdded: count(state.correctionsAdded),
        failedInRun: count(state.failedInRun),
      }),
    completed: (state) =>
      ContextAgentKnowledgeTrackingState.cases.Completed.make({
        startedAt: state.startedAt,
        completedAt: state.completedAt,
        processed: count(state.processed),
        topicsAdded: count(state.topicsAdded),
        correctionsAdded: count(state.correctionsAdded),
        failedInRun: count(state.failedInRun),
      }),
    failed: (state) =>
      ContextAgentKnowledgeTrackingState.cases.Failed.make({
        failure: toJobFailure(state.reason),
        at: state.at,
        processed: count(state.processed),
      }),
    stopped: (state) =>
      ContextAgentKnowledgeTrackingState.cases.Stopped.make({
        at: state.at,
        processed: count(state.processed),
      }),
  }),
  wikiCompilation: EngineWikiCompileState.match(raw.wikiCompilation, {
    idle: () => ContextAgentWikiCompileState.cases.Idle.make({}),
    running: (state) =>
      ContextAgentWikiCompileState.cases.Running.make({
        startedAt: state.startedAt,
        phase: state.phase,
        clustersDone: count(state.clustersDone),
        clustersTotal: count(state.clustersTotal),
        entriesPrepared: count(state.entriesPrepared),
      }),
    completed: (state) =>
      ContextAgentWikiCompileState.cases.Completed.make({
        startedAt: state.startedAt,
        completedAt: state.completedAt,
        clustersProcessed: count(state.clustersProcessed),
        added: {
          domainPages: count(state.added.domainPages),
          domainRules: count(state.added.domainRules),
          knowledgeArticles: count(state.added.knowledgeArticles),
          adrs: count(state.added.adrs),
          vocabularyTerms: count(state.added.vocabularyTerms ?? state.added.glossaryTerms ?? 0),
        },
        skippedImpure: count(state.skippedImpure),
        skippedWithoutUserStatement: count(state.skippedWithoutUserStatement),
        skippedNonReusableKnowledge: count(state.skippedNonReusableKnowledge),
      }),
    failed: (state) =>
      ContextAgentWikiCompileState.cases.Failed.make({
        failure: toJobFailure(state.reason),
        at: state.at,
      }),
    stopped: (state) =>
      ContextAgentWikiCompileState.cases.Stopped.make({
        at: state.at,
      }),
  }),
  pendingWikiProposals: raw.pendingWikiProposals.map((proposal) => ({
    proposalId: proposal.proposalId,
    openedAt: proposal.openedAt,
    entryCount: count(proposal.entryCount),
  })),
});

export const readProjectKnowledgeJobs = (
  httpClient: HttpClient.HttpClient,
  appUrl: string,
  input: { readonly projectId: string },
): Effect.Effect<ContextAgentProjectKnowledgeJobsResult, ContextAgentAppSettingsError> => {
  const path = `/api/projects/${encodeURIComponent(input.projectId)}/knowledge-jobs`;
  return Effect.gen(function* () {
    const answer = yield* getAppSettingAnswer(httpClient, appUrl, path);
    if (isRouteMissing(answer)) {
      return ContextAgentProjectKnowledgeJobsResult.cases.Unsupported.make({});
    }
    const raw = yield* readAppSettingAnswer(EngineProjectKnowledgeJobsView)(answer);
    return ContextAgentProjectKnowledgeJobsResult.cases.Available.make({
      jobs: toKnowledgeJobsData(raw),
    });
  });
};

export const runProjectKnowledgeJob = Effect.fn("EngineKnowledge.runProjectKnowledgeJob")(
  function* (
    httpClient: HttpClient.HttpClient,
    appUrl: string,
    input: {
      readonly projectId: string;
      readonly command: ContextAgentProjectKnowledgeJobCommand;
    },
  ): Effect.fn.Return<ContextAgentProjectKnowledgeJobsResult, ContextAgentAppSettingsError> {
    const encoded = yield* encodeKnowledgeJobCommand(
      ProjectKnowledgeJobCommandUnion.match(input.command, {
        StartTracking: ({ retryFailed }) =>
          EngineKnowledgeJobCommand.cases.start_tracking.make(
            retryFailed === undefined ? {} : { retryFailed },
          ),
        StopTracking: () => EngineKnowledgeJobCommand.cases.stop_tracking.make({}),
        StartWiki: () => EngineKnowledgeJobCommand.cases.start_wiki.make({}),
        StopWiki: () => EngineKnowledgeJobCommand.cases.stop_wiki.make({}),
        ApproveWikiProposal: ({ proposalId }) =>
          EngineKnowledgeJobCommand.cases.approve_wiki_proposal.make({ proposalId }),
        DiscardWikiProposal: ({ proposalId }) =>
          EngineKnowledgeJobCommand.cases.discard_wiki_proposal.make({ proposalId }),
      }),
    ).pipe(
      Effect.mapError(() =>
        settingsError("refused", "Could not encode knowledge batch job command."),
      ),
    );
    const request = HttpClientRequest.post(
      `${normalizeAppUrl(appUrl)}/api/projects/${encodeURIComponent(input.projectId)}/knowledge-jobs`,
    );
    const answer = yield* sendToEngine(
      httpClient,
      HttpClientRequest.bodyJsonUnsafe(request, encoded),
      failures,
    );
    if (isRouteMissing(answer)) {
      return ContextAgentProjectKnowledgeJobsResult.cases.Unsupported.make({});
    }
    const raw = yield* readEngineAnswer(EngineProjectKnowledgeJobsView, failures)(answer);
    return ContextAgentProjectKnowledgeJobsResult.cases.Available.make({
      jobs: toKnowledgeJobsData(raw),
    });
  },
);
