/**
 * The wiki entries, conflicts, Domain Questions and assumptions the context-agent app sends, for one
 * Goal on its board and for a whole project in the settings alike, with long texts cut.
 * @module provider-context-agent/server/engineWiki
 */
import {
  ContextAgentAssumption,
  ContextAgentDomainQuestion,
  ContextAgentQuestionAnswer,
  ContextAgentQuestionBundle,
  ContextAgentQuestionChoice,
  ContextAgentQuestionSuggestedGoal,
  ContextAgentWikiAdr,
  ContextAgentWikiConflict,
  ContextAgentWikiDomainPage,
  ContextAgentWikiDomainRule,
  ContextAgentWikiProvenance,
  ContextAgentWikiRejectedAlternative,
  ContextAgentWikiSpecAnchor,
  ContextAgentWikiVocabularyTerm,
} from "@t3tools/contracts/contextAgentBoard";
import { ContextAgentWikiKnowledgeArticle } from "@t3tools/contracts/contextAgentSettings";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { AbsentAsNull, CutText, ReadableItems, readAs } from "./engineSchema.ts";
import { engineUnionOf } from "./engineUnion.ts";

export const TitleText = CutText(240);
export const NoteText = CutText(1_200);
export const BodyText = CutText(8_000);
export const MarkdownText = CutText(24_000);

/** An entry as the app lists it, beside whether the Goal's Overlay changed it. */
const listedEntry = <Entry>(entry: Schema.Codec<Entry, unknown>) =>
  readAs(
    Schema.Struct({
      value: Schema.Record(Schema.String, Schema.Unknown),
      fromOverlay: Schema.Boolean,
    }),
    entry,
    ({ value, fromOverlay }) => ({ ...value, fromOverlay }),
  );

const EngineWikiProvenance = Schema.Struct({
  ...ContextAgentWikiProvenance.fields,
  quote: NoteText,
});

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

export const EngineVocabularyTerm = listedEntry(
  Schema.Struct({
    ...ContextAgentWikiVocabularyTerm.fields,
    domainTerm: TitleText,
    codeTerm: TitleText,
    meaning: NoteText,
    provenance: Schema.optionalKey(EngineWikiProvenance),
  }),
);

export const EngineWikiConflict = engineUnionOf(ContextAgentWikiConflict);

export const EngineSuggestedGoal = Schema.Struct({
  ...ContextAgentQuestionSuggestedGoal.fields,
  statement: CutText(1_500),
  rationale: NoteText,
});

export const EngineDomainQuestion = Schema.Struct({
  ...ContextAgentDomainQuestion.fields,
  recipientRole: TitleText,
  question: NoteText,
  context: NoteText,
  choices: Schema.Array(
    Schema.Struct({
      ...ContextAgentQuestionChoice.fields,
      label: TitleText,
      experience: NoteText,
      buildCost: NoteText,
    }),
  ),
  defaultRationale: NoteText,
  answer: Schema.NullOr(
    Schema.Struct({
      ...ContextAgentQuestionAnswer.fields,
      note: AbsentAsNull(NoteText),
      suggestedGoal: AbsentAsNull(EngineSuggestedGoal),
    }),
  ),
});

export const EngineQuestionBundle = Schema.Struct({
  ...ContextAgentQuestionBundle.fields,
  recipientRole: TitleText,
  copyText: MarkdownText,
});

export const EngineAssumption = Schema.Struct({
  ...ContextAgentAssumption.fields,
  summary: NoteText,
  rationale: NoteText,
});
