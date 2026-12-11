/**
 * The app's tagged unions as its HTTP API sends them: the ones it stores under `type`, the others
 * under `_tag`. Either reads into `_tag` values, so constructors, `guards` and `match` stay Effect's.
 * @module provider-context-agent/server/engineUnion
 */
import * as Schema from "effect/Schema";

type JsonTagged<Tag extends string, Fields extends Schema.Struct.Fields> = Schema.encodeKeys<
  Schema.TaggedStruct<Tag, Fields>,
  { readonly _tag: "type" }
>;

/** A `Schema.TaggedStruct` whose JSON names it under `type`. */
export const JsonTaggedStruct = <
  const Tag extends string,
  const Fields extends Schema.Struct.Fields,
>(
  tag: Tag,
  fields: Fields,
): JsonTagged<Tag, Fields> =>
  Schema.TaggedStruct(tag, fields).pipe(Schema.encodeKeys({ _tag: "type" }));

/** A `Schema.TaggedUnion` whose JSON names the case under `type`. */
export const JsonTaggedUnion = <const CasesByTag extends Record<string, Schema.Struct.Fields>>(
  casesByTag: CasesByTag,
): Schema.TaggedUnion<{
  readonly [Tag in keyof CasesByTag & string]: JsonTagged<Tag, CasesByTag[Tag]>;
}> => {
  const union = Schema.Union(
    Object.entries(casesByTag).map(([tag, fields]) => JsonTaggedStruct(tag, fields)),
  ).pipe(Schema.toTaggedUnion("_tag"));
  const { tag, cases, isAnyOf, guards, match, matchOrElse } = union;
  return Schema.make(union.ast, { tag, cases, isAnyOf, guards, match, matchOrElse });
};

const sameFields = <const Tag extends string, const Fields extends Schema.Struct.Fields>(
  tags: ReadonlyArray<Tag>,
  fields: Fields,
) => Object.fromEntries(tags.map((tag) => [tag, fields])) as { readonly [K in Tag]: Fields };

/**
 * A union whose cases the app names under `_tag`, read leniently: every case reads the same
 * optional fields, so a field the app adds never fails the read; a case it adds does.
 */
export const engineUnion = <const Tag extends string, const Fields extends Schema.Struct.Fields>(
  tags: ReadonlyArray<Tag>,
  fields: Fields,
) => Schema.TaggedUnion(sameFields(tags, fields));

/** A union the app stores, whose cases it names under `type`. */
export const engineJsonUnion = <
  const Tag extends string,
  const Fields extends Schema.Struct.Fields,
>(
  tags: ReadonlyArray<Tag>,
  fields: Fields,
) => JsonTaggedUnion(sameFields(tags, fields));

/** What each case of `Union` stands for here, as `match` handlers; naming every case is checked. */
export type CaseMap<Union extends { readonly cases: object }, Value> = {
  readonly [K in keyof Union["cases"]]: () => Value;
};
