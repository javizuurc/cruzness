#!/usr/bin/env node
import { homedir } from "node:os";
import path from "node:path";
import { readCruznessConfig } from "../src/cruzness-config.mjs";
import { splitRouterOverrides, syncOverrideFile } from "../src/model-router.mjs";

const clear = process.argv.includes("--clear");
let trusted = {};
if (!clear) {
  const { router } = await readCruznessConfig(process.cwd());
  if (!router.enabled) {
    throw new Error("Enable router.enabled in cruzness.yml before applying router settings.");
  }
  ({ trusted } = splitRouterOverrides(router.overrides));
  if (!process.argv.includes("--trust-project")) {
    throw new Error(
      "Project-provided global-only router settings affect every project and can change " +
        "classifier destinations, trusted work roots or commands. Review cruzness.yml and " +
        "rerun with --trust-project to accept them.",
    );
  }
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
