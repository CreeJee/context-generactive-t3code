import { assert, describe, it } from "vite-plus/test";

import {
  openVocabularyTerm,
  vocabularyDraftProblem,
  vocabularyPutOf,
  vocabularyTermConflict,
  withOpenVocabularyTerm,
} from "./contextAgentWiki.ts";

const order = {
  term: "주문",
  codeTerm: "Order",
  meaning: "A confirmed purchase",
  forbiddenSynonyms: ["purchase, or buy"],
};

describe("a vocabulary term open in a form", () => {
  it("saves back what was read, with a comma inside an expression to avoid", () => {
    const { _tag, ...saved } = vocabularyPutOf(openVocabularyTerm(order)) ?? {};
    assert.equal(_tag, "Put");
    assert.deepEqual(saved, { ...order, replaces: "주문", asRead: order });
  });

  it("does not save a term without a name or a meaning", () => {
    assert.isNull(vocabularyPutOf(openVocabularyTerm(null)));
  });

  it("names the limit it goes over", () => {
    const { draft } = openVocabularyTerm(order);
    assert.isNull(vocabularyDraftProblem(draft));
    for (const over of [
      { term: "가".repeat(81) },
      { codeTerm: "a".repeat(81) },
      { meaning: "a".repeat(401) },
      { forbiddenSynonyms: "a".repeat(81) },
      { forbiddenSynonyms: Array.from({ length: 11 }, (_, index) => index).join("\n") },
    ]) {
      const term = { asRead: order, draft: { ...draft, ...over } };
      assert.isNotNull(vocabularyDraftProblem(term.draft));
      assert.isNull(vocabularyPutOf(term));
    }
  });

  it("sees that the term changed or went away after it was opened", () => {
    const term = openVocabularyTerm(order);
    const changed = { ...order, meaning: "Any purchase" };
    assert.isNull(vocabularyTermConflict(term, [{ ...order }]));
    assert.deepEqual(vocabularyTermConflict(term, [changed]), { current: changed });
    assert.deepEqual(vocabularyTermConflict(term, []), { current: null });
  });

  it("keeps the other open terms when one opens or changes", () => {
    const added = openVocabularyTerm(null);
    const typed = { ...added, draft: { ...added.draft, term: "환불" } };
    const openTerms = withOpenVocabularyTerm([typed], openVocabularyTerm(order));
    assert.lengthOf(openTerms, 2);
    assert.equal(openTerms[0], typed);
    assert.lengthOf(withOpenVocabularyTerm(openTerms, openVocabularyTerm(order)), 2);
  });
});
