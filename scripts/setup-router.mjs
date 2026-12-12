#!/usr/bin/env node
import { homedir } from "node:os";
import path from "node:path";
import { readCruznessConfig } from "../src/cruzness-config.mjs";
import { splitRouterOverrides, syncOverrideFile } from "../src/model-router.mjs";

const { router } = await readCruznessConfig(process.cwd());
const clear = process.argv.includes("--clear");
if (!clear && !router.enabled) {
  throw new Error("Enable router.enabled in cruzness.yml before applying router settings.");
}
const { trusted } = splitRouterOverrides(router.overrides);
if (!clear) {
  const routing = (trusted.routing ??= {});
  const classifier = (routing.classifier ??= {});
  classifier.backend ??= "host";
  if (classifier.backend === "host") classifier.model ??= "opencode-go/jev-1.14";
}
const folder = path.join(homedir(), ".config", "opencode");
await syncOverrideFile(folder, clear ? {} : trusted, "globalOverrides");
console.log(
  `${clear ? "Cleared" : "Applied"} global router settings in ${folder}. Use /reload in OpenCode.`,
);
