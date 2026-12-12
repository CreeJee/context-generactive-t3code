// oxlint-disable effecttsgo/node-builtin-import -- electron-builder calls this hook outside any Effect runtime.
import * as NodeChildProcess from "node:child_process";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

const prepareServerCompileCache: (context: AfterPackContext) => Promise<void> =
  NodeModule.createRequire(import.meta.url)("./prepare-server-compile-cache.cjs");

interface AfterPackContext {
  readonly appOutDir: string;
  readonly electronPlatformName: string;
  readonly packager: {
    readonly appInfo: { readonly id: string; readonly productFilename: string };
  };
}

/**
 * The designated requirement an unsigned macOS build carries. Squirrel.Mac installs an update
 * only when it satisfies the running app's designated requirement, and an ad hoc signature's
 * implicit one is its own cdhash, which no later build can match.
 */
export function adHocDesignatedRequirement(appId: string): string {
  return `designated => identifier "${appId}"`;
}

// Runs only for unsigned macOS builds. electron-builder skips afterSign when nothing signs, and
// the fuse flip that follows re-signs ad hoc with --preserve-metadata=requirements, so the
// requirement set here is the one the shipped app carries.
export default async function afterPack(context: AfterPackContext): Promise<void> {
  await prepareServerCompileCache(context);
  const { id, productFilename } = context.packager.appInfo;
  const app = NodePath.join(context.appOutDir, `${productFilename}.app`);
  // Signs the outer bundle only; --deep would give nested helpers the app's identifier.
  NodeChildProcess.execFileSync(
    "codesign",
    ["--force", "--sign", "-", "--requirements", `=${adHocDesignatedRequirement(id)}`, app],
    { stdio: "inherit" },
  );
}
