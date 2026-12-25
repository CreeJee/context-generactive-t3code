import {
  APP_DOWNLOAD_URL,
  createHourlyCheck,
  fetchApkUpdate,
  fetchAppStoreUpdate,
} from "@t3tools/client-runtime/app-store";
import * as Atom from "effect/reactivity/Atom";
import { Platform } from "nitro-ui-core";

import { onAppStateChange } from "../../platform/deviceSignals.ts";
import { openUrl, t3Platform } from "../../platform/native.ts";
import { appAtomRegistry } from "../../state/registry.ts";

/** The newer release this device can install, or null. */
export const storeUpdateAtom = Atom.make<string | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("nitro:store-update"),
);

async function readStoreUpdate(): Promise<string | null> {
  const build = t3Platform().getAppBuild();
  if (Platform.OS === "android") {
    return fetchApkUpdate({ applicationId: build.bundleId, appVersion: build.version });
  }
  return fetchAppStoreUpdate({
    bundleId: build.bundleId,
    appVersion: build.version,
    osVersion: build.systemVersion,
  });
}

export function installStoreUpdateChecks(): () => void {
  const check = createHourlyCheck(async () => {
    appAtomRegistry.set(storeUpdateAtom, await readStoreUpdate());
  });
  check();
  return onAppStateChange((state) => {
    if (state === "active") check();
  });
}

export function openStorePage(): void {
  openUrl(APP_DOWNLOAD_URL);
}
