import { Plugin } from "@opencode/plugin/tui";
import { onTaskCompletion } from "../src/task-completion.mjs";
import { registerRouterStatus } from "../src/router-tui.mjs";
import { registerTelemetryCommand } from "../src/telemetry/tui.mjs";

export default Plugin.define({
  id: "cruzness.tui",
  async setup(context) {
    const stopNotifications = onTaskCompletion(
      context.data,
      () => context.client,
      (notification) =>
        context.attention.notify({
          ...notification,
          notification: { when: "blurred" },
          sound: false,
        }),
    );
    const stopStatus = await registerRouterStatus(context);
    registerTelemetryCommand(context);
    return () => {
      stopNotifications();
      stopStatus?.();
    };
  },
});
