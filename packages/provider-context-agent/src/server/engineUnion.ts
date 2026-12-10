/**
 * The app's tagged unions as its HTTP API sends them, read leniently: every case reads the same
 * optional fields, so a field the app adds to a case never fails the read; a case it adds does.
 * @module provider-context-agent/server/engineUnion
 */
import * as Schema from "effect/Schema";

export const engineUnion = <const Tag extends string, const Fields extends Schema.Struct.Fields>(
  tags: ReadonlyArray<Tag>,
  fields: Fields,
) =>
  Schema.TaggedUnion(
    Object.fromEntries(tags.map((tag) => [tag, fields])) as { readonly [K in Tag]: Fields },
  );

/** What each case of `Union` stands for here, as `match` handlers; naming every case is checked. */
export type CaseMap<Union extends { readonly cases: object }, Value> = {
  readonly [K in keyof Union["cases"]]: () => Value;
};
