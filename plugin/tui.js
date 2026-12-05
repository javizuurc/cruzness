import { Plugin } from "@opencode/plugin/tui";
import guiExperimental from "./gui-experimental.cjs";

export default Plugin.define({
  id: "cruzness.tui",
  setup(context) {
    return guiExperimental.onTaskCompletion(
      context.data,
      () => context.client,
      (notification) =>
        context.attention.notify({
          ...notification,
          notification: { when: "blurred" },
          sound: { name: "done", when: "focused" },
        }),
    );
  },
});
