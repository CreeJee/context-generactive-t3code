import { DEFAULT_HOSTED_APP_URL } from "@t3tools/shared/connectAuth";
import { afterEach, expect, it, vi } from "vite-plus/test";

import appleAppSiteAssociation from "../web/public/.well-known/apple-app-site-association.json";
import assetLinks from "../web/public/.well-known/assetlinks.json";

// Keep config parsing independent of local env files and build credentials.
vi.mock("../../scripts/lib/public-config.ts", () => ({
  loadRepoEnv: () => ({ APP_VARIANT: process.env.APP_VARIANT }),
}));

afterEach(() => {
  vi.unstubAllEnvs();
});

async function loadConfig(variant: string | undefined) {
  vi.resetModules();
  vi.stubEnv("APP_VARIANT", variant);
  return (await import("./app.config.ts")).default;
}

it.each(["prod"])("rejects APP_VARIANT=%j before selecting production IDs", async (value) => {
  await expect(loadConfig(value)).rejects.toThrow(
    "APP_VARIANT must be development, preview, or production.",
  );
});

it.each([
  [undefined, "com.creejee.contextagent"],
  ["production", "com.creejee.contextagent"],
])("keeps the iOS and Android identifiers for APP_VARIANT=%j", async (value, identifier) => {
  const config = await loadConfig(value);
  expect(config.ios?.bundleIdentifier).toBe(identifier);
  expect(config.android?.package).toBe(identifier);
  expect(config.name).toBe("Context Agent");
  expect(config.scheme).toBe("context-agent");
  expect(config.updates?.enabled).toBe(false);
  expect(config.updates?.url).toBeUndefined();
  // Copied thread links open this app only while app.t3.codes lists it.
  const host = new URL(DEFAULT_HOSTED_APP_URL).host;
  expect(config.ios?.associatedDomains).toContain(`applinks:${host}`);
  expect(appleAppSiteAssociation.applinks.details[0]?.appIDs).toContain(
    `${config.ios?.appleTeamId}.${identifier}`,
  );
  expect(config.android?.intentFilters?.[0]?.data).toEqual([
    { scheme: "https", host, pathPrefix: "/threads/" },
  ]);
  expect(assetLinks.map((link) => link.target.package_name)).toContain(identifier);
});

it("computes deterministic Android versionCode values from semver", async () => {
  const { resolveAndroidVersionCode } = await import("./app.config.ts");
  expect(resolveAndroidVersionCode(undefined, "0.5.2")).toBe(5002);
  expect(resolveAndroidVersionCode(undefined, "1.2.3-dev.4")).toBe(1_002_003);
  expect(resolveAndroidVersionCode("42", "0.5.2")).toBe(42);
  expect(resolveAndroidVersionCode("0", "0.5.2")).toBe(5002);
  expect(resolveAndroidVersionCode(undefined, "invalid")).toBe(1);
});
