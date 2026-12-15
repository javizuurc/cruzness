const taskCompletionPreferences = {
  id: "cruzness.notifications",
  methods: {
    taskComplete: {
      input: { type: "object", additionalProperties: false },
      output: {
        type: "object",
        properties: { enabled: { type: "boolean" } },
        required: ["enabled"],
        additionalProperties: false,
      },
    },
  },
  events: {},
};

// Desktop loads this CommonJS adapter independently; its handler stays local
// instead of importing the ESM TUI/server module across module systems.
function onTaskCompletion(data, getClient, notify) {
  const pending = new AbortController();
  const stop = data.on("session.execution.succeeded", async (event) => {
    const directory = event.location?.directory;
    if (!directory) return;

    const preference = await getClient()
      .rpc(taskCompletionPreferences)
      .taskComplete({}, { location: { directory }, signal: pending.signal })
      .catch((error) => {
        if (!pending.signal.aborted && error?.type !== "rpc.unavailable") {
          console.error("CruzNess could not read the task notification preference", error);
        }
      });

    if (preference?.enabled && !pending.signal.aborted) {
      return notify({ title: "CruzNess", message: "Task completed" }, event);
    }
  });

  return () => {
    pending.abort();
    stop();
  };
}

exports.taskCompletionPreferences = taskCompletionPreferences;
exports.onTaskCompletion = onTaskCompletion;

// Desktop loads this CommonJS file on its own, without the server's dependencies.
exports.default = {
  setup(context) {
    const { createKeyed } = require("@opencode/plugin/gui");
    const { onCleanup } = require("solid-js");

    createKeyed(
      () => context.servers.get("sidecar")?.data,
      (data) => {
        const stop = onTaskCompletion(
          data,
          () => context.client,
          (notification, event) =>
            context.attention.notify({
              ...notification,
              sound: false,
              id: `cruzness:${event.id}`,
              session: { server: "sidecar", id: event.data.sessionID },
            }),
        );
        onCleanup(stop);
      },
    );
  },
};
