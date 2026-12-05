export const taskCompletionPreferences = {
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

export function onTaskCompletion(data, getClient, notify) {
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
