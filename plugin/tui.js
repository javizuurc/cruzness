import { Plugin } from "@opencode/plugin/tui";
import { onTaskCompletion } from "./task-completion.mjs";

export default Plugin.define({
  id: "cruzness.tui",
  setup(context) {
    return onTaskCompletion(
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
