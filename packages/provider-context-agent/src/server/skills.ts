/**
 * The engine's skills as T3 lists them: the app's catalog for a folder, so the composer's `$`
 * menu and the tools settings show the skills the engine's runs read there.
 *
 * @module provider-context-agent/server/skills
 */
import type { ServerProviderSkill } from "@t3tools/contracts/server";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import type * as HttpClient from "effect/http/HttpClient";

import { ENGINE_FAILURE_MESSAGES, getFromEngine, normalizeEngineUrl } from "./engineHttp.ts";

/** `GET /api/projects/skills?folder=`: the skills the engine's runs read in that folder. */
const EngineSkillCatalog = Schema.Struct({
  skills: Schema.Array(
    Schema.Struct({
      scope: Schema.String,
      name: Schema.Trim,
      description: Schema.Trim,
      directory: Schema.Trim,
    }),
  ),
});

/** T3's word for where a skill comes from (`resolveProviderSkillSourceKind`). */
const SOURCES: Readonly<Record<string, string>> = {
  builtin: "system",
  global: "user",
  project: "project",
  promoted: "project",
};

/** Each skill of the catalog with a name, enabled: T3 applies the user's own switches. */
const providerSkillsOf = ({
  skills,
}: typeof EngineSkillCatalog.Type): ReadonlyArray<ServerProviderSkill> =>
  skills
    .filter(({ name }) => name !== "")
    .map(({ name, description, directory, scope }) => ({
      name,
      path: directory === "" ? `context-agent://skill/${encodeURIComponent(name)}` : directory,
      enabled: true,
      ...(description === "" ? {} : { description }),
      ...Option.match(Record.get(SOURCES, scope), {
        onNone: () => ({}),
        onSome: (source) => ({ scope: source }),
      }),
    }));

export const fetchEngineSkills = (
  httpClient: HttpClient.HttpClient,
  engineUrl: string,
  cwd: string,
): Effect.Effect<ReadonlyArray<ServerProviderSkill>, string> =>
  Effect.map(
    getFromEngine(
      httpClient,
      `${normalizeEngineUrl(engineUrl)}/api/projects/skills?folder=${encodeURIComponent(cwd)}`,
      EngineSkillCatalog,
      ENGINE_FAILURE_MESSAGES,
    ),
    providerSkillsOf,
  );
