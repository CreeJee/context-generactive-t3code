/**
 * The wiki entries, conflicts, Domain Questions and assumptions the context-agent engine sends, for one
 * Goal on its board and for a whole project in the settings alike, with long texts cut.
 * @module provider-context-agent/server/engineWiki
 */
import {
  ContextAgentAgentAssumption,
  ContextAgentDomainQuestion,
  ContextAgentDomainQuestionAnswer,
  ContextAgentDomainQuestionBundle,
  ContextAgentDomainQuestionChoice,
  ContextAgentDomainQuestionSuggestedGoal,
  ContextAgentWikiAdr,
  ContextAgentWikiConflict,
  ContextAgentWikiDomainPage,
  ContextAgentWikiDomainRule,
  ContextAgentWikiEntryKind,
  ContextAgentWikiKnowledgeArticle,
  ContextAgentWikiProvenance,
  ContextAgentWikiRejectedAlternative,
  ContextAgentWikiRemovedEntry,
  ContextAgentWikiSpecAnchor,
  ContextAgentWikiVocabularyEntry,
} from "@t3tools/contracts/contextAgentBoard";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { AbsentAsNull, CutText, cutTo, ReadableItems, readAs } from "./engineSchema.ts";
import { engineUnionOf } from "./engineUnion.ts";

export const TitleText = CutText(240);
export const NoteText = CutText(1_200);
export const BodyText = CutText(8_000);
export const MarkdownText = CutText(24_000);

/** An entry as the app lists it, beside whether the Goal's Overlay changed it. */
const listedEntry = <Entry extends Schema.Constraint>(value: Entry) =>
  Schema.Struct({ value, fromOverlay: Schema.Boolean });

const EngineWikiProvenance = readAs(
  Schema.Struct({
    ...ContextAgentWikiProvenance.fields,
    quote: NoteText,
    memoryNodeId: AbsentAsNull(Schema.String),
  }).pipe(Schema.encodeKeys({ memoryNodeId: "memoryEntryId" })),
  Schema.toType(ContextAgentWikiProvenance),
  ({ memoryNodeId, ...source }) => (memoryNodeId === null ? source : { ...source, memoryNodeId }),
);

const EngineDomainRule = Schema.Struct({
  ...ContextAgentWikiDomainRule.fields,
  body: NoteText,
  provenance: EngineWikiProvenance,
  specAnchor: AbsentAsNull(ContextAgentWikiSpecAnchor),
});

export const EngineDomainPage = listedEntry(
  Schema.Struct({
    ...ContextAgentWikiDomainPage.fields,
    title: TitleText,
    summary: NoteText,
    rules: ReadableItems(EngineDomainRule),
  }),
);

export const EngineKnowledgeArticle = listedEntry(
  Schema.Struct({
    ...ContextAgentWikiKnowledgeArticle.fields,
    title: TitleText,
    summary: NoteText,
    body: BodyText,
    provenance: EngineWikiProvenance,
  }),
);

const adrFields = Struct.omit(ContextAgentWikiAdr.fields, ["supersededBy"]);
export const EngineAdr = listedEntry(
  readAs(
    Schema.Struct({
      ...adrFields,
      title: TitleText,
      status: Schema.Struct({
        type: ContextAgentWikiAdr.fields.status,
        supersededBy: AbsentAsNull(TitleText),
      }),
      problem: NoteText,
      decision: NoteText,
      rejectedAlternatives: Schema.optionalKey(
        Schema.Array(
          Schema.Struct({
            ...ContextAgentWikiRejectedAlternative.fields,
            alternative: TitleText,
            reason: NoteText,
          }),
        ),
      ),
      invariants: Schema.Array(NoteText),
    }),
    Schema.toType(ContextAgentWikiAdr),
    ({ status: { type, supersededBy }, ...adr }) => ({ ...adr, status: type, supersededBy }),
  ),
);

/** Its names stay whole: a Goal's changes tell which entry they are about by its koreanName. */
export const EngineVocabularyEntry = listedEntry(
  Schema.Struct({
    ...ContextAgentWikiVocabularyEntry.fields,
    meaning: NoteText,
    provenance: Schema.optionalKey(EngineWikiProvenance),
  }),
);

/** A domain rule's key in the wiki; its id alone names it only within its page. */
export const domainRuleKey = ({
  slug,
  ruleId,
}: {
  readonly slug: string;
  readonly ruleId: string;
}) => `${slug}/${ruleId}`;

/** Changed entries of one kind, each by its key and the name `identify` makes of its fields. */
const ChangedEntries = <const Fields extends { readonly [Field in string]: typeof Schema.String }>(
  kind: ContextAgentWikiEntryKind,
  fields: Fields,
  identify: (entry: Schema.Struct<Fields>["Type"]) => {
    readonly key: string;
    readonly name: string;
  },
) =>
  ReadableItems(
    readAs(Schema.Struct(fields), ContextAgentWikiRemovedEntry, (entry) => {
      const { key, name } = identify(entry);
      return { kind, key, name: cutTo(1_200)(name) };
    }),
  );

const Changes = <Entries extends Schema.Top>(entries: Entries) =>
  Schema.Struct({ added: entries, modified: entries, removed: entries });

const ChangedAdrs = ChangedEntries(
  "adr",
  { adrId: Schema.String, title: Schema.String },
  ({ adrId, title }) => ({ key: adrId, name: `${adrId} ${title}` }),
);

/** What an Overlay changes against Base: an entry it sets just as Base has it is in none of these. */
export const EngineWikiChanges = Schema.Struct({
  domainPages: Changes(
    ChangedEntries(
      "domain_page",
      { slug: Schema.String, title: Schema.String },
      ({ slug, title }) => ({ key: slug, name: title }),
    ),
  ),
  domainRules: Changes(
    ChangedEntries(
      "domain_rule",
      { slug: Schema.String, ruleId: Schema.String, body: Schema.String },
      ({ body, ...rule }) => ({
        key: domainRuleKey(rule),
        name: `${domainRuleKey(rule)} ${body}`,
      }),
    ),
  ),
  knowledgeArticles: Changes(
    ChangedEntries(
      "knowledge_article",
      { slug: Schema.String, title: Schema.String },
      ({ slug, title }) => ({ key: slug, name: title }),
    ),
  ),
  adrs: Schema.Struct({ ...Changes(ChangedAdrs).fields, superseded: ChangedAdrs }),
  vocabularyEntries: Changes(
    ChangedEntries(
      "vocabulary_entry",
      { koreanName: Schema.String, englishName: Schema.String },
      ({ koreanName, englishName }) => ({
        key: koreanName,
        name: `${koreanName} ↔ ${englishName}`,
      }),
    ),
  ),
});

export const EngineWikiConflict = engineUnionOf(ContextAgentWikiConflict);

export const EngineSuggestedGoal = Schema.Struct({
  ...ContextAgentDomainQuestionSuggestedGoal.fields,
  statement: CutText(1_500),
  // Older engines also wrote this prefix when a pull request failed or a Plan closed.
  rationale: readAs(NoteText, Schema.String, (text) =>
    text.replace(
      /^병합 뒤에 (.+?)의 답이 도착해 이번 Goal에는 반영되지 않았습니다\./u,
      "$1의 답변은 현재 Goal에 반영되지 않았습니다.",
    ),
  ),
});

export const EngineDomainQuestion = Schema.Struct({
  ...ContextAgentDomainQuestion.fields,
  recipientRole: TitleText,
  question: NoteText,
  context: NoteText,
  choices: Schema.Array(
    Schema.Struct({
      ...ContextAgentDomainQuestionChoice.fields,
      label: TitleText,
      experience: NoteText,
      buildCost: NoteText,
    }),
  ),
  defaultRationale: NoteText,
  answer: Schema.NullOr(
    Schema.Struct({
      ...ContextAgentDomainQuestionAnswer.fields,
      note: AbsentAsNull(NoteText),
      suggestedGoal: AbsentAsNull(EngineSuggestedGoal),
    }),
  ),
});

export const EngineDomainQuestionBundle = Schema.Struct({
  ...ContextAgentDomainQuestionBundle.fields,
  recipientRole: TitleText,
  copyText: MarkdownText,
});

export const EngineAgentAssumption = Schema.Struct({
  ...ContextAgentAgentAssumption.fields,
  summary: NoteText,
  rationale: NoteText,
});
