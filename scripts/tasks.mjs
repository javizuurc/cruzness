#!/usr/bin/env node
import path from "node:path";
import { readCruznessConfig } from "../src/cruzness-config.mjs";
import { closeTask, heartbeatTask, startTask } from "../src/maintenance/tasks.mjs";

const args = process.argv.slice(2);
const [command] = args;
const options = {};
let id;
for (let index = 1; index < args.length; index++) {
  const arg = args[index];
  if (!arg.startsWith("--")) {
    if (id === undefined) id = arg;
    continue;
  }
  const key = arg.slice(2);
  const value = args[index + 1];
  if (value !== undefined && !value.startsWith("--")) {
    options[key] = value;
    index++;
  } else {
    options[key] = true;
  }
}

if (!command || command === "help" || options.help) {
  console.log(`Uso: cruzness-tasks <start|heartbeat|close> <id> [--base <branch>] [--directory <path>]

Reads maintenance.tasks_file from cruzness.yml. start creates .cruzness/worktrees/<id>
and branch task/<id> from maintenance.default_base (or --base), then records the task.
heartbeat refreshes lastHeartbeat; close sets closedAt so maintenance cleanup can reclaim
the worktree and merged branch after closed_retention_days.`);
} else {
  if (!id) throw new Error("A task id is required");
  const directory = path.resolve(options.directory ?? process.cwd());
  const { maintenance } = await readCruznessConfig(directory);
  if (!maintenance.tasks_file) {
    throw new Error("Set maintenance.tasks_file in cruzness.yml before using cruzness-tasks");
  }
  const common = { directory, tasksFile: maintenance.tasks_file, id };
  let task;
  if (command === "start") {
    task = await startTask({
      ...common,
      base: options.base ?? maintenance.default_base,
      closedStates: maintenance.closed_states,
    });
  } else if (command === "heartbeat") {
    task = await heartbeatTask(common);
  } else if (command === "close") {
    task = await closeTask({ ...common, status: maintenance.closed_states[0] });
  } else {
    throw new Error(`Unknown command: ${command}`);
  }
  console.log(`${command} ${task.id} (${task.status})`);
}
