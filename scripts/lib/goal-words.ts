/**
 * The Goal words of `docs/internals/context-agent-vocabulary.md`, each with its one English and one
 * Korean name, and the catalog messages that break a pair.
 */
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

/** An app's committed messages in one language, by key. */
export const Catalog = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));
type Catalog = typeof Catalog.Type;

const ANY_MESSAGE = /./su;
/** `Verify` also means signing in or checking a download, which Korean words differently. */
const ABOUT_A_GOAL = /\bgoals?\b|\bcards?\b|\bspec\b|\bexpected results?\b|\bverdict\b/iu;

const GOAL_WORDS = [
  // `/goal` is a command, which stays as it is typed.
  { pair: "Goal = Goal", english: /(?<!\/)\bgoals?\b/iu, korean: /Goal/u, where: ANY_MESSAGE },
  { pair: "Planner = 플래너", english: /\bplanners?\b/iu, korean: /플래너/u, where: ANY_MESSAGE },
  {
    pair: "Expected result = 기대 결과",
    english: /\bexpected results?\b/iu,
    korean: /기대 결과/u,
    where: ANY_MESSAGE,
  },
  {
    pair: "Acceptance criteria = 완료 조건",
    english: /\bacceptance criteria\b/iu,
    korean: /완료 조건/u,
    where: ANY_MESSAGE,
  },
  {
    pair: "Verification = 검증",
    english: /\bverif(?:y|ies|ied|ying|ications?|iers?)\b/iu,
    korean: /검증/u,
    where: ABOUT_A_GOAL,
  },
];

/** Names these words had before, in either language. */
const RETIRED_NAMES = /\bOutcomes\b|\bDone when\b|\bOrchestrator\b|목표|오케스트레이터/u;

/** A message's words. A value in it is a nested `[name]`, or `[name, "plural", branches]`. */
const wordsOf = (message: unknown): string => {
  if (Predicate.isString(message)) return message;
  if (Array.isArray(message))
    return message.map((part) => wordsOf(Array.isArray(part) ? part[2] : part)).join(" ");
  return Predicate.isObject(message) ? Object.values(message).map(wordsOf).join(" ") : "";
};

/** Each message whose Korean and English do not name a Goal word alike, with the pair it breaks. */
export const brokenGoalWords = (english: Catalog, korean: Catalog): ReadonlyArray<string> =>
  Object.entries(english).flatMap(([key, message]) => {
    const [source, translation] = [wordsOf(message), wordsOf(korean[key])];
    const broken = GOAL_WORDS.filter(
      (word) =>
        word.where.test(source) && word.english.test(source) !== word.korean.test(translation),
    ).map(({ pair }) => pair);
    const retired = [source, translation].flatMap((text) => RETIRED_NAMES.exec(text)?.[0] ?? []);
    return [...broken, ...retired.map((name) => `retired name "${name}"`)].map(
      (reason) => `${key}: ${reason}\n  en: ${source}\n  ko: ${translation}`,
    );
  });
