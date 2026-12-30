import { assert, describe, it } from "vite-plus/test";

import {
  isWikiProposal,
  openVocabularyEntry,
  pendingWikiChanges,
  vocabularyDraftProblem,
  vocabularyEntryConflict,
  vocabularyPutOf,
  withOpenVocabularyEntry,
  wikiHistoryText,
} from "./contextAgentWiki.ts";

it("only offers proposal actions for memory drafts, even when the Goal has no conversation title", () => {
  const openedAt = "2026-12-30";
  const changes = pendingWikiChanges(
    {
      overlays: [
        {
          goalInstanceId: "goal-1",
          origin: "goal",
          sessionId: "s1",
          sessionTitle: null,
          status: "approved",
          promotedRevision: null,
          openedAt,
          entryCount: 2,
        },
      ],
    },
    [{ proposalId: "proposal-1", openedAt, entryCount: 3 }],
  );
  assert.deepEqual(
    changes.map((change) => [change.id, isWikiProposal(change)]),
    [
      ["proposal-1", true],
      ["goal-1", false],
    ],
  );
});

it("distinguishes approval evidence from the rule in force now and a missing record", () => {
  const text = wikiHistoryText({
    history: [
      {
        id: 1,
        action: "approved",
        recordedAt: "2026-12-30",
        statement: "Notify before expiry",
        planVersion: 2,
        commits: [],
        assumptions: [],
        baseRevision: 1,
        revisionId: 4,
        entries: [
          {
            kind: "domain_rule",
            key: "refund/period",
            dependency: true,
            before: JSON.stringify({ body: "7 days" }),
            after: null,
            current: JSON.stringify({ body: "14 days" }),
          },
        ],
        questions: [
          JSON.stringify({
            question: { question: "When?", choices: [{ id: "1", label: "One day before" }] },
            answer: { choiceId: "1" },
          }),
        ],
      },
    ],
  });
  assert.include(text, "Notify before expiry");
  assert.include(text, "At the time\n7 days\nCurrent wiki\n14 days");
  assert.include(text, "One day before");
  assert.notInclude(text, "Still current");
  assert.equal(wikiHistoryText({}), "No record of the spec at that time.");
});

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
