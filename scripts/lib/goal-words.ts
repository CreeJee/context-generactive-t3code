/**
 * The Goal words of `docs/internals/context-agent-vocabulary.md`, each with its one English and one
 * Korean name, and the catalog messages that break a pair.
 */
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

/** An app's committed messages in one language, by key. */
export const Catalog = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));
type Catalog = typeof Catalog.Type;

const GOAL_WORDS = [
  // `/goal` is a command, which stays as it is typed.
  { pair: "Goal = Goal", english: /(?<!\/)\bgoals?\b/iu, korean: /Goal/u },
  { pair: "Planner = 플래너", english: /\bplanners?\b/iu, korean: /플래너/u },
  {
    pair: "Expected result = 기대 결과",
    english: /\bexpected results?\b/iu,
    korean: /기대 결과/u,
  },
  {
    pair: "Acceptance criteria = 완료 조건",
    english: /\bacceptance criteria\b/iu,
    korean: /완료 조건/u,
  },
];

/** Elsewhere `Verify` also means signing in or checking a download, which Korean words differently. */
const OWN_SCREEN_WORDS = [
  ...GOAL_WORDS,
  { pair: "Memory Node = 메모리 노드", english: /\bmemory nodes?\b/iu, korean: /메모리 노드/u },
  { pair: "Memory Edge = 메모리 엣지", english: /\bmemory edges?\b/iu, korean: /메모리 엣지/u },
  {
    pair: "Memory Batch Wiki Drafting = 메모리 배치 위키 초안 작성",
    english: /\bmemory batch wiki drafting\b/iu,
    korean: /메모리 배치 위키 초안 작성/u,
  },
  { pair: "Model role = 모델 역할", english: /\bmodel roles?\b/iu, korean: /모델 역할/u },
  {
    pair: "Goal model role = Goal 모델 역할",
    english: /\bGoal model roles?\b/iu,
    korean: /Goal 모델 역할/u,
  },
  {
    pair: "Goal Merge Briefing = Goal 병합 브리핑",
    english: /\bGoal merge briefings?\b/iu,
    korean: /Goal 병합 브리핑/u,
  },
  {
    pair: "Goal Task Merge = Goal 태스크 병합",
    english: /\bGoal task merge\b/iu,
    korean: /Goal 태스크 병합/u,
  },
  { pair: "Goal Merge = Goal 병합", english: /\bGoal merge\b/iu, korean: /Goal 병합/u },
  {
    pair: "Goal Merge Review = Goal 병합 검토",
    english: /\bGoal merge reviews?\b/iu,
    korean: /Goal 병합 검토/u,
  },
  {
    pair: "Goal Branch = Goal 브랜치",
    english: /\bGoal(?:['’]s)? branch(?:es)?\b/iu,
    korean: /Goal 브랜치/u,
  },
  {
    pair: "Goal Target Branch = Goal 대상 브랜치",
    english: /\bGoal(?:['’]s)? target branch(?:es)?\b/iu,
    korean: /Goal 대상 브랜치/u,
  },
  { pair: "Git Worktree = Git 워크트리", english: /\bGit worktrees?\b/iu, korean: /Git 워크트리/u },
  {
    pair: "Goal Scheduler = Goal 스케줄러",
    english: /\bGoal schedulers?\b/iu,
    korean: /Goal 스케줄러/u,
  },
  {
    pair: "Goal Execution Order = Goal 실행 순서",
    english: /\bGoal execution order\b/iu,
    korean: /Goal 실행 순서/u,
  },
  {
    pair: "Goal Verification = Goal 검증",
    english: /\bGoal verifications?\b/iu,
    korean: /Goal 검증(?!자)/u,
  },
  {
    pair: "Goal Task Rule = Goal 태스크 규칙",
    english: /\bGoal task rules?\b/iu,
    korean: /Goal 태스크 규칙/u,
  },
  { pair: "Plan Approval = Plan 승인", english: /\bPlan approval\b/iu, korean: /Plan 승인/u },
  {
    pair: "Goal Task Verification = Goal 태스크 검증",
    english: /\bGoal task verification\b/iu,
    korean: /Goal 태스크 검증(?!자)/u,
  },
  {
    pair: "Expected Result Verification = 기대 결과 검증",
    english: /\bExpected result verification\b/iu,
    korean: /기대 결과 검증(?!자)/u,
  },
  {
    pair: "Spec Verification = 스펙 검증",
    english: /\bspec verification\b/iu,
    korean: /스펙 검증/u,
  },
  { pair: "Goal Pause = Goal 일시정지", english: /\bGoal paused?\b/iu, korean: /Goal 일시정지/u },
  {
    pair: "Goal Cancellation = Goal 취소",
    english: /\bGoal cancellation\b/iu,
    korean: /Goal 취소/u,
  },
  {
    pair: "Goal Dependency = Goal 간 의존 관계",
    english: /\bGoal dependenc(?:y|ies)\b/iu,
    korean: /Goal 간 의존 관계/u,
  },
  {
    pair: "Plan Verification = Plan 검증",
    english: /\bPlan verification\b/iu,
    korean: /Plan 검증/u,
  },
  { pair: "Unverified = 미검증", english: /\bunverified\b/iu, korean: /미검증/u },
  {
    pair: "Goal Task Reconciliation = Goal 태스크 재조정",
    english: /\b(?:Goal task reconciliation|reconciling Goal tasks?)\b/iu,
    korean: /Goal 태스크 재조정/u,
  },
  { pair: "Goal task = Goal 태스크", english: /\bGoal tasks?\b/iu, korean: /Goal 태스크/u },
  { pair: "Board = 보드", english: /\bboards?\b/iu, korean: /보드/u },
  {
    pair: "Orchestration = 오케스트레이션",
    english: /\borchestration\b/iu,
    korean: /오케스트레이션/u,
  },
  {
    pair: "Verification = 검증",
    english: /\bverif(?:y|ies|ied|ying|ications?|iers?)\b/iu,
    korean: /(?<!미)검증/u,
  },
];

/** Names Context Agent's own screens avoid for these words, in either language. */
const AVOIDED_NAMES =
  /\bcards?\b|\boutcomes?\b|\bdone when\b|\borchestrator\b|\bkanban\b|\b(?:board|goal) checkpoints?\b|(?:보드|Goal) 체크포인트|\bGoal task(?:['’]s)? target branch(?:es)?\b|Goal 태스크 대상 브랜치|\bpre-release briefing\b|배포 전 브리핑|\bproject schedulers?\b|프로젝트 스케줄러|\bgoal order\b|Goal 순서|\b(?:run|board) loops?\b|\b(?:plan|goal(?: task)?|execution|run) steps?\b|실행 루프|(?:실행|Plan) 단계|\b(?:goal|task|spec) check\b|카드|목표|오케스트레이터|칸반|보드 루프|(?:Goal|태스크|스펙|결과) 확인/iu;

/** A message's words. A value in it is a nested `[name]`, or `[name, "plural", branches]`. */
const wordsOf = (message: unknown): ReadonlyArray<string> => {
  if (Predicate.isString(message)) return [message];
  if (Array.isArray(message))
    return message.flatMap((part) => wordsOf(Array.isArray(part) ? part[2] : part));
  return Predicate.isObject(message) ? Object.values(message).flatMap(wordsOf) : [];
};

/** The runs of words between quotes, tags and braces, which source code and a message share. */
const phrasesOf = (text: string): ReadonlyArray<string> =>
  text
    .split(/["'`<>{}$]/u)
    .map((phrase) => phrase.replace(/\s+/gu, " ").trim())
    .filter((phrase) => /\p{L}/u.test(phrase));

/**
 * Each message whose Korean and English do not name a Goal word alike, with the pair it breaks.
 * `ownSources` is the source of Context Agent's own screens: a catalog does not say where a message is from.
 */
export const brokenGoalWords = ({
  english,
  korean,
  ownSources,
}: {
  readonly english: Catalog;
  readonly korean: Catalog;
  readonly ownSources: ReadonlyArray<string>;
}): ReadonlyArray<string> => {
  const ownPhrases = new Set(ownSources.flatMap(phrasesOf));
  return Object.entries(english).flatMap(([key, message]) => {
    const isOwn = wordsOf(message)
      .flatMap(phrasesOf)
      .every((phrase) => ownPhrases.has(phrase));
    const [source, translation] = [wordsOf(message).join(" "), wordsOf(korean[key]).join(" ")];
    const broken = (isOwn ? OWN_SCREEN_WORDS : GOAL_WORDS)
      .filter((word) => word.english.test(source) !== word.korean.test(translation))
      .map(({ pair }) => pair);
    const avoided = isOwn
      ? [source, translation].flatMap((text) => AVOIDED_NAMES.exec(text)?.[0] ?? [])
      : [];
    return [...broken, ...avoided.map((name) => `avoided name "${name}"`)].map(
      (reason) => `${key}: ${reason}\n  en: ${source}\n  ko: ${translation}`,
    );
  });
};
