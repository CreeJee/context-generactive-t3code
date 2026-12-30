/**
 * The app's tagged unions as its HTTP API sends them, each case named under `type`. They read into
 * `_tag` values, so constructors, `guards` and `match` stay Effect's.
 * @module provider-context-agent/server/engineUnion
 */
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import * as String from "effect/String";

import { readAs } from "./engineSchema.ts";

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

/**
 * The name of a case where the contract keeps only the name: `awaiting_check` for the app's
 * `AwaitingCheck`. `renamed` holds the ones that differ in more than spelling.
 */
export const CaseName = <Names extends Schema.Codec<string, string>>(
  names: Names,
  renamed: Readonly<Record<string, Names["Encoded"]>> = {},
) =>
  readAs(Schema.String, Schema.String, (name) =>
    Option.getOrElse(Record.get(renamed, name), () => String.pascalToSnake(name)),
  ).pipe(Schema.decodeTo(names, SchemaTransformation.passthrough({ strict: false })));

type ContractCase =
  | { readonly fields: Schema.Struct.Fields }
  /** A case that renames a field in T3's own JSON. */
  | { readonly to: { readonly fields: Schema.Struct.Fields } };

type FieldName<Case> = Case extends unknown ? Exclude<keyof Case, "_tag"> & string : never;
type FieldValue<Case, Name> = Case extends unknown
  ? Name extends keyof Case
    ? Case[Name]
    : never
  : never;

/**
 * A contract's union as the app writes it: each case under `type`, by default in snake case, such
 * as `base_changed` for `BaseChanged`. `fields` reads a field in another way than the contract
 * does, and `keys` names the fields the app calls differently.
 */
export const engineUnionOf = <
  Union extends Schema.Top & { readonly cases: Readonly<Record<string, ContractCase>> },
>(
  union: Union,
  {
    nameOf = String.pascalToSnake,
    fields = {},
    keys = {},
  }: {
    readonly nameOf?: (tag: string) => string;
    readonly fields?: {
      readonly [Name in FieldName<Union["Type"]>]?: Schema.Codec<
        FieldValue<Union["Type"], Name>,
        unknown
      >;
    };
    readonly keys?: { readonly [Name in FieldName<Union["Type"]>]?: string };
  } = {},
): Schema.Codec<Union["Type"], unknown> => {
  const ownFields: { readonly [name: string]: Schema.Constraint | undefined } = fields;
  const cases = Object.entries(union.cases).map(([tag, contract]) =>
    Schema.Struct({
      ...Record.map(
        "fields" in contract ? contract.fields : contract.to.fields,
        (field, name) => ownFields[name] ?? field,
      ),
      _tag: Schema.Literal(nameOf(tag)).transform(tag),
    }).pipe(Schema.encodeKeys({ ...keys, _tag: "type" })),
  );
  return Schema.make(Schema.Union(cases).ast);
};
