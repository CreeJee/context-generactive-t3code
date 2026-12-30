import { assert, describe, it } from "vite-plus/test";

import {
  openVocabularyEntry,
  vocabularyDraftProblem,
  vocabularyEntryConflict,
  vocabularyPutOf,
  withOpenVocabularyEntry,
} from "./contextAgentWiki.ts";

const order = {
  koreanName: "주문",
  englishName: "Order",
  meaning: "A confirmed purchase",
  forbiddenSynonyms: ["purchase, or buy"],
};

describe("a vocabulary entry open in a form", () => {
  it("saves back what was read, with a comma inside an expression to avoid", () => {
    const { _tag, ...saved } = vocabularyPutOf(openVocabularyEntry(order)) ?? {};
    assert.equal(_tag, "Save");
    assert.deepEqual(saved, { ...order, replaces: "주문", asRead: order });
  });

  it("does not save an entry without a Korean name or a meaning", () => {
    assert.isNull(vocabularyPutOf(openVocabularyEntry(null)));
  });

  it("names the limit it goes over", () => {
    const { draft } = openVocabularyEntry(order);
    assert.isNull(vocabularyDraftProblem(draft));
    for (const over of [
      { koreanName: "가".repeat(81) },
      { englishName: "a".repeat(81) },
      { meaning: "a".repeat(401) },
      { forbiddenSynonyms: "a".repeat(81) },
      { forbiddenSynonyms: Array.from({ length: 11 }, (_, index) => index).join("\n") },
    ]) {
      const entry = { asRead: order, draft: { ...draft, ...over } };
      assert.isNotNull(vocabularyDraftProblem(entry.draft));
      assert.isNull(vocabularyPutOf(entry));
    }
  });

  it("sees that the entry changed or went away after it was opened", () => {
    const entry = openVocabularyEntry(order);
    const changed = { ...order, meaning: "Any purchase" };
    assert.isNull(vocabularyEntryConflict(entry, [{ ...order }]));
    assert.deepEqual(vocabularyEntryConflict(entry, [changed]), { current: changed });
    assert.deepEqual(vocabularyEntryConflict(entry, []), { current: null });
  });

  it("keeps the other open entries when one opens or changes", () => {
    const added = openVocabularyEntry(null);
    const typed = { ...added, draft: { ...added.draft, koreanName: "환불" } };
    const openEntries = withOpenVocabularyEntry([typed], openVocabularyEntry(order));
    assert.lengthOf(openEntries, 2);
    assert.equal(openEntries[0], typed);
    assert.lengthOf(withOpenVocabularyEntry(openEntries, openVocabularyEntry(order)), 2);
  });
});
