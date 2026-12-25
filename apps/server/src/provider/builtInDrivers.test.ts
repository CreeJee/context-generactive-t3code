import {
  providerInstanceConfigEnabledFlag,
  resolveProviderInstanceEnabled,
} from "@t3tools/contracts/settings";
import { expect, it } from "vite-plus/test";

import { BUILT_IN_DRIVERS } from "./builtInDrivers.ts";

// Clients show this answer; the server runs an instance without a saved flag by the driver's own.
it.each(BUILT_IN_DRIVERS.map((driver) => [driver.driverKind, driver] as const))(
  "agrees with %s about whether it starts enabled",
  (_kind, driver) => {
    expect(resolveProviderInstanceEnabled({ driver: driver.driverKind })).toBe(
      providerInstanceConfigEnabledFlag(driver.defaultConfig()) ?? true,
    );
  },
);
