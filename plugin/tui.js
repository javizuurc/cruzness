import { Plugin } from "@opencode/plugin/tui";
import { registerRouterStatus } from "../src/router-tui.mjs";
import { registerTelemetryCommand } from "../src/telemetry/tui.mjs";

export default Plugin.define({
  id: "cruzness.tui",
  async setup(context) {
    const stopStatus = await registerRouterStatus(context);
    registerTelemetryCommand(context);
    return () => stopStatus?.();
  },
});
