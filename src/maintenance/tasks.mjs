import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

export async function readTaskInventory(directory, tasksFile) {
  if (typeof tasksFile !== "string" || tasksFile.trim() === "") {
    throw new TypeError("tasksFile must be a non-empty path");
  }
  const file = await readFile(resolve(directory, tasksFile), "utf8");
  const value = JSON.parse(file);
  const tasks = Array.isArray(value) ? value : value?.tasks;
  if (
    !Array.isArray(tasks) ||
    tasks.some((task) => !task || typeof task !== "object" || typeof task.id !== "string")
  ) {
    throw new TypeError("task inventory must be an array of tasks with string ids");
  }
  return tasks;
}

export function createTaskSource({ directory, tasksFile, listTasks, getTask }) {
  const source = {
    listTasks:
      listTasks ??
      (tasksFile == null ? async () => [] : () => readTaskInventory(directory, tasksFile)),
    getTask: getTask ?? (async (id) => (await source.listTasks()).find((task) => task?.id === id)),
  };
  return source;
}
