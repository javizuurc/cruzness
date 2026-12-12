export const routerStatus = {
  id: "cruzness.router",
  methods: {
    statusOptions: {
      input: { type: "object", additionalProperties: false },
      output: {
        type: "object",
        properties: {
          enabled: { type: "boolean" },
          footer: { type: "boolean" },
          childView: { type: "boolean" },
          runningRow: { type: "boolean" },
          maxRows: { type: "integer" },
        },
        additionalProperties: false,
      },
    },
  },
  events: {},
};

export async function registerRouterStatus(context) {
  try {
    const location = context.location ?? context.data.location.default();
    const options = await context.client.rpc(routerStatus).statusOptions({}, { location });
    if (!options.enabled) return;
    const { default: status } = await import("opencode-model-router/tui.ts");
    return status.setup({ ...context, options });
  } catch (error) {
    if (error?.type !== "rpc.unavailable") {
      context.ui.toast.show({
        message: `CruzNess router status: ${error.message}`,
        variant: "warning",
      });
    }
  }
}
