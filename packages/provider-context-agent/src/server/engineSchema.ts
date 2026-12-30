/**
 * Pieces for reading the context-agent engine's JSON straight into T3's contract: a contract's own
 * fields read what the app names alike, and these read the rest.
 * @module provider-context-agent/server/engineSchema
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";

/** `from` read as `to`; nothing here is ever sent back to the app. */
export const readAs = <From extends Schema.Top, To extends Schema.Top>(
  from: From,
  to: To,
  read: (value: From["Type"]) => To["Encoded"],
) =>
  from.pipe(
    Schema.decodeTo(to, {
      decode: SchemaGetter.transform(read),
      encode: SchemaGetter.forbidden(() => "The app's answers are only read."),
    }),
  );

export const cutTo = (limit: number) => (text: string) =>
  text.length <= limit ? text : `${text.slice(0, limit - 1).trimEnd()}…`;

/** A text a client shows, cut to `limit` characters. */
export const CutText = (limit: number) => readAs(Schema.String, Schema.String, cutTo(limit));

/** A value the app leaves out when it has none. */
export const AbsentAsNull = <Value extends Schema.Top>(value: Value) =>
  Schema.NullOr(value).pipe(Schema.withDecodingDefault(Effect.succeed(null)));

/**
 * The first `most` items of a list, each read on its own: one this client cannot read leaves out
 * only itself.
 */
export const ReadableItems = <Item extends Schema.Top & { readonly DecodingServices: never }>(
  item: Item,
  most = Number.POSITIVE_INFINITY,
) => {
  const readItem = Schema.decodeUnknownOption(item);
  return readAs(Schema.Array(Schema.Unknown), Schema.Array(Schema.toType(item)), (items) =>
    Arr.getSomes(items.slice(0, most).map((value) => readItem(value))),
  );
};

/** A list an older app leaves out. */
export const AbsentAsEmpty = <
  Items extends Schema.Top & { readonly Encoded: ReadonlyArray<unknown> },
>(
  items: Items,
) => items.pipe(Schema.withDecodingDefault(Effect.succeed([])));

/** One of the app's codes in the contract's words; a code without one reads as `other`. */
export const KnownCode = <const Word extends string>(words: Readonly<Record<string, Word>>) =>
  readAs(
    Schema.String,
    Schema.Literals([...Object.values(words), "other"]),
    (code): Word | "other" => Option.getOrElse(Record.get(words, code), () => "other" as const),
  );
