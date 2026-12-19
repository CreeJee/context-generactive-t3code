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
  version: "0.7.0",
  repository: "CreeJee/context-generactive-ai-agent",
  sha256: {
    "darwin-arm64": "7e488b1347de5f3d51b44b7bcc51baabb58b3cb4ce3a110641f77b2e267767dc",
    "win32-x64": "35ceb21dd9a99adb69bc90bc0fa585765136a027c760b06f4d1e908cac43c0fb",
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
