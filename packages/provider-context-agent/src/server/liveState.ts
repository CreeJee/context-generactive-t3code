/**
 * Views of the context-agent engine kept current while someone watches them: each part of a view is
 * read again after a change that can affect it, once for a whole burst of changes.
 *
 * @module provider-context-agent/server/liveState
 */
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as RcMap from "effect/RcMap";
import * as Record from "effect/Record";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { ALL_TOPICS } from "./engineEvents.ts";

/** Long enough to gather the changes one step of the app announces. */
const DEBOUNCE = Duration.millis(150);
/** Leaving a view and coming back keeps it instead of reading it whole again. */
const IDLE_TIME_TO_LIVE = Duration.seconds(5);

export interface LiveStateOptions {
  readonly debounce?: Duration.Input;
  readonly idleTimeToLive?: Duration.Input;
}

export interface LiveState<Part, Value> {
  /** The view now and after each change of it. */
  readonly values: Stream.Stream<Value>;
  /** Reads these parts again, as after a command changed them. */
  readonly refresh: (parts: ReadonlyArray<Part>) => Effect.Effect<void>;
}

/** Follows a view while the scope is open. */
export const followLiveState = Effect.fn("LiveState.follow")(function* <
  Part extends string,
  State,
  Value,
>(
  view: {
    /** The topics each part is read again on; `ALL_TOPICS` reads every part. */
    readonly topics: Readonly<Record<Part, ReadonlyArray<string>>>;
    readonly changes: Stream.Stream<string>;
    readonly initial: State;
    readonly read: (parts: ReadonlySet<Part>, state: State) => Effect.Effect<State>;
    /** What viewers see of the state; none until it is worth showing. */
    readonly shown: (state: State) => Option.Option<Value>;
  },
  { debounce = DEBOUNCE }: LiveStateOptions = {},
): Effect.fn.Return<LiveState<Part, Value>, never, Scope.Scope> {
  const stale = yield* Queue.unbounded<Part>();
  const refresh = (parts: ReadonlyArray<Part>) => Effect.asVoid(Queue.offerAll(stale, parts));
  const parts = Record.keys(view.topics);
  yield* view.changes.pipe(
    Stream.runForEach((topic) =>
      refresh(
        topic === ALL_TOPICS ? parts : parts.filter((part) => view.topics[part].includes(topic)),
      ),
    ),
    Effect.forkScoped,
  );
  const nextParts = Effect.gen(function* () {
    const first = yield* Queue.take(stale);
    yield* Effect.sleep(debounce);
    return new Set([first, ...(yield* Queue.clear(stale))]);
  });
  const values = yield* Stream.fromEffectRepeat(nextParts).pipe(
    Stream.scanEffect(
      () => view.initial,
      (state, stale) => view.read(stale, state),
    ),
    Stream.map(view.shown),
    Stream.filter(Option.isSome),
    Stream.map(({ value }) => value),
    Stream.changes,
    Stream.broadcast({ capacity: "unbounded", replay: 1 }),
  );
  return { values, refresh };
});

/** How each part of a view is read. */
export type PartReaders<State, E = never> = {
  readonly [Part in keyof State]: Effect.Effect<State[Part], E>;
};

/** `state` with `parts` read again; an answer that `isMissing` keeps the part as it was. */
export const readParts = <State extends object, E = never>(
  readers: PartReaders<State, E>,
  parts: Iterable<keyof State>,
  state: State,
  isMissing: (answer: State[keyof State]) => boolean = () => false,
): Effect.Effect<State, E> =>
  Effect.map(
    Effect.forEach(parts, (part) => Effect.map(readers[part], (answer) => ({ part, answer })), {
      concurrency: "unbounded",
    }),
    (answers) => ({
      ...state,
      ...Object.fromEntries(
        answers
          .filter(({ answer }) => !isMissing(answer))
          .map(({ part, answer }) => [part, answer]),
      ),
    }),
  );

/** One followed view per key for all who watch it, closed soon after the last of them leaves. */
export const shareLiveState = Effect.fnUntraced(function* <Key, Part, Value>(
  follow: (key: Key) => Effect.Effect<LiveState<Part, Value>, never, Scope.Scope>,
  { idleTimeToLive = IDLE_TIME_TO_LIVE }: LiveStateOptions = {},
) {
  const views = yield* RcMap.make({ lookup: follow, idleTimeToLive });
  return {
    subscribe: (key: Key): Stream.Stream<Value> =>
      Stream.unwrap(Effect.map(RcMap.get(views, key), ({ values }) => values)),
    /** Nothing happens while nobody watches the view. */
    refresh: (key: Key, parts: ReadonlyArray<Part>): Effect.Effect<void> =>
      Effect.scoped(
        Effect.flatMap(
          RcMap.getOption(views, key),
          Option.match({ onNone: () => Effect.void, onSome: (view) => view.refresh(parts) }),
        ),
      ),
  };
});
