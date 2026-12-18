import { runTelemetryCommand } from "./command.mjs";

// Registers `/telemetry [comando] [periodo]` as a local TUI slash command.
// The report is computed in-process and shown in a dialog: no model call.
export function registerTelemetryCommand(context) {
  context.keymap.layer(() => ({
    commands: [
      {
        id: "cruzness.telemetry",
        title: "Cruzness telemetry",
        description: "Estadísticas locales de uso, consumo y eficiencia",
        slash: { name: "telemetry", aliases: ["tele"] },
        run: async (input) => {
          const directory =
            context.location?.directory ?? context.data.location.default().directory;
          let message;
          try {
            message = await runTelemetryCommand({ directory, input });
          } catch (error) {
            message = `Error: ${error.message}`;
          }
          await context.ui.dialog.alert({ title: "Cruzness · Telemetry", message });
        },
      },
    ],
  }));
}
