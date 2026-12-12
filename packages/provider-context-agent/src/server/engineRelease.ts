/**
 * The engine release downloaded when the provider's command is empty. T3 and the engine change
 * their HTTP API together, so each T3 build pins its engine; a new engine release is taken by
 * bumping the version and each target's sha256 (the release's `<asset>.sha256`).
 */
import { releaseAssetUrl } from "@t3tools/shared/cliRelease";
import * as Option from "effect/Option";

import { CONTEXT_AGENT_COMMAND } from "./acpSupport.ts";

export interface EngineRelease {
  readonly version: string;
  /** The GitHub repository whose release holds the assets. */
  readonly repository: string;
  /** Each target's asset sha256, by `<platform>-<arch>` as Node names them. */
  readonly sha256: Readonly<Partial<Record<string, string>>>;
}

export const ENGINE_RELEASE: EngineRelease = {
  version: "0.4.0",
  repository: "CreeJee/context-generactive-ai-agent",
  sha256: {
    "darwin-arm64": "bcab4413b45ab2878ddd75b0a752074acc83c99fb168d8aa1ab016baa5622c15",
    "win32-x64": "a78db85db62276fffcd2e04651a36c9456e5c09501b580fee1d395cf23048e42",
  },
};

export interface EngineReleaseAsset {
  readonly name: string;
  readonly sha256: string;
  /** The executable inside the archive. */
  readonly executable: string;
}

/** The release's asset for `platform`-`arch`, named as the engine's release workflow names it. */
export const engineReleaseAsset = (
  release: EngineRelease,
  platform: NodeJS.Platform,
  arch: string,
): Option.Option<EngineReleaseAsset> => {
  const target = `${platform}-${arch}`;
  const windows = platform === "win32";
  return Option.map(Option.fromNullishOr(release.sha256[target]), (sha256) => ({
    name: `${CONTEXT_AGENT_COMMAND}-${release.version}-${target}.${windows ? "zip" : "tar.gz"}`,
    sha256,
    executable: windows ? `${CONTEXT_AGENT_COMMAND}.exe` : CONTEXT_AGENT_COMMAND,
  }));
};

export const engineAssetUrl = (release: EngineRelease, asset: EngineReleaseAsset) =>
  releaseAssetUrl(
    `https://github.com/${release.repository}/releases/download`,
    release.version,
    asset.name,
  );
