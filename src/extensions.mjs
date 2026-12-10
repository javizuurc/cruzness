import { readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = new URL("../extensions/", import.meta.url);
let packages;

export function loadExtensionPackages() {
  return (packages ??= readdir(root, { withFileTypes: true }).then((entries) =>
    Promise.all(
      entries
        .filter((entry) => entry.isDirectory())
        .map(({ name }) => name)
        .sort()
        .map(async (name) => {
          const directory = new URL(`${name}/`, root);
          const { default: extension } = await import(new URL("extension.mjs", directory).href);
          return { ...extension, directory: fileURLToPath(directory) };
        }),
    ),
  ));
}
