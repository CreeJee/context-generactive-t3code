import { assert, describe, it } from "vite-plus/test";

import {
  glossaryDraftProblem,
  glossaryPutOf,
  glossaryWordConflict,
  openGlossaryWord,
  withOpenGlossaryWord,
} from "./contextAgentWiki.ts";

const order = {
  term: "주문",
  codeTerm: "Order",
  meaning: "A confirmed purchase",
  forbiddenSynonyms: ["purchase, or buy"],
};

describe("a glossary word open in a form", () => {
  it("saves back what was read, with a comma inside a word to avoid", () => {
    const { _tag, ...saved } = glossaryPutOf(openGlossaryWord(order)) ?? {};
    assert.equal(_tag, "Put");
    assert.deepEqual(saved, { ...order, replaces: "주문", asRead: order });
  });

  it("does not save a word without a name or a meaning", () => {
    assert.isNull(glossaryPutOf(openGlossaryWord(null)));
  });

  it("names the limit it goes over", () => {
    const { draft } = openGlossaryWord(order);
    assert.isNull(glossaryDraftProblem(draft));
    for (const over of [
      { term: "가".repeat(81) },
      { codeTerm: "a".repeat(81) },
      { meaning: "a".repeat(401) },
      { forbiddenSynonyms: "a".repeat(81) },
      { forbiddenSynonyms: Array.from({ length: 11 }, (_, index) => index).join("\n") },
    ]) {
      const word = { asRead: order, draft: { ...draft, ...over } };
      assert.isNotNull(glossaryDraftProblem(word.draft));
      assert.isNull(glossaryPutOf(word));
    }
  });

  it("sees that the word changed or went away after it was opened", () => {
    const word = openGlossaryWord(order);
    const changed = { ...order, meaning: "Any purchase" };
    assert.isNull(glossaryWordConflict(word, [{ ...order }]));
    assert.deepEqual(glossaryWordConflict(word, [changed]), { current: changed });
    assert.deepEqual(glossaryWordConflict(word, []), { current: null });
  });

  it("keeps the other open words when one opens or changes", () => {
    const added = openGlossaryWord(null);
    const typed = { ...added, draft: { ...added.draft, term: "환불" } };
    const openWords = withOpenGlossaryWord([typed], openGlossaryWord(order));
    assert.lengthOf(openWords, 2);
    assert.equal(openWords[0], typed);
    assert.lengthOf(withOpenGlossaryWord(openWords, openGlossaryWord(order)), 2);
  });
});
