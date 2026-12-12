/**
 * The engine release downloaded when the provider's command is empty. T3 and the engine change
 * their HTTP API together, so each T3 build pins its engine; a new engine release is taken by
 * bumping the version and each asset's sha256 (the release's `<asset>.sha256`).
 */

export interface EngineReleaseAsset {
  readonly name: string;
  readonly sha256: string;
  /** The executable inside the archive. */
  readonly executable: string;
}

export interface EngineRelease {
  readonly version: string;
  /** The GitHub repository whose release holds the assets. */
  readonly repository: string;
  /** Assets by `<platform>-<arch>`, as Node names them. */
  readonly assets: Readonly<Partial<Record<string, EngineReleaseAsset>>>;
}

export const ENGINE_RELEASE: EngineRelease = {
  version: "0.4.0",
  repository: "CreeJee/context-generactive-ai-agent",
  assets: {
    "darwin-arm64": {
      name: "context-agent-0.4.0-darwin-arm64.tar.gz",
      sha256: "bcab4413b45ab2878ddd75b0a752074acc83c99fb168d8aa1ab016baa5622c15",
      executable: "context-agent",
    },
    "win32-x64": {
      name: "context-agent-0.4.0-win32-x64.zip",
      sha256: "a78db85db62276fffcd2e04651a36c9456e5c09501b580fee1d395cf23048e42",
      executable: "context-agent.exe",
    },
  },
};

export const engineAssetUrl = (release: EngineRelease, asset: EngineReleaseAsset) =>
  `https://github.com/${release.repository}/releases/download/${release.version}/${asset.name}`;
