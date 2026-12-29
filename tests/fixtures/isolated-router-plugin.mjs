import { writeFile } from "node:fs/promises";
import path from "node:path";
import {
  getConfigNotices,
  loadConfig,
  resolveRouting,
} from "opencode-model-router/src/router/config.ts";
import {
  createClassifierBackend,
  CLASS_OPTIONS,
} from "opencode-model-router/src/routing/classify/index.ts";
import plugin from "../../plugin/index.js";
import {
  routerGenerate,
  specialistClassifier,
  specialistRouting,
} from "../../src/model-router.mjs";

export default {
  id: "router-fixture",
  async setup(ctx) {
    const t0 = Date.now();
    const mark = (m) => console.error("ROUTER-FIXTURE", Date.now() - t0, m);
    mark("start");
    let tui;
    const dispose = await plugin.setup({
      ...ctx,
      mcp: {
        ...ctx.mcp,
        transform() {},
        // Advertise the docs server to the router without connecting to it.
        list: async () => ({ data: [{ name: "context7", status: { status: "connected" } }] }),
      },
      rpc: {
        ...ctx.rpc,
        async register(contract, methods) {
          if (contract.id === "cruzness.router") tui = await methods.statusOptions();
          return ctx.rpc.register(contract, methods);
        },
      },
    });
    const { directory } = ctx.location;
    const { engine, classifier } = resolveRouting(loadConfig(directory), "v2");
    const model = { providerID: "opencode-go", id: "jev-1.14", type: "decision" };
    const generate = routerGenerate({
      location: ctx.location,
      model: { list: async () => ({ data: [model] }) },
      experimental: {
        generate: {
          async decisions({ input, questions, model: selected }, { signal }) {
            if (`${selected.providerID}/${selected.id}` !== classifier.model || !signal)
              throw Error("Bad decision request");
            const answers = questions.map(({ name, choices }, index) => ({
              name,
              type: "choice",
              choice: input[0].text.includes("invalid")
                ? "unknown"
                : choices.find(({ value }) => value === (index === 0 ? "review" : "implement"))
                    .value,
            }));
            return { answers: answers.reverse() };
          },
        },
      },
    });
    const backend = createClassifierBackend(classifier, { generate, logger: console });
    const options = { choices: CLASS_OPTIONS, random: Math.random };
    const single = await backend.classify({ text: "first" }, options);
    const batch = await backend.classifyMany([{ text: "first" }, { text: "second" }], options);
    const invalid = await backend.classify({ text: "invalid" }, options);
    const agent = "security/appsec";
    const routing = specialistRouting([agent], await specialistClassifier(directory));
    routing.refresh({ get: (id) => ({ model: { providerID: "fixture", id } }) });
    const selected = await Promise.all(
      [
        "Find the file named config.js",
        "Check https://example.test/config for the current settings",
        "Implement a helper in config.js",
        "Design the production architecture",
        "[route class=search risk=high]\nFind config.js",
      ].map(async (prompt) => {
        const input = { agent, prompt };
        await routing.select(input);
        if (
          !input.prompt.startsWith(
            prompt.startsWith("[route") ? "[route pin class=search risk=high]" : "[route pin]",
          )
        )
          throw Error("Missing dispatch pin");
        return input.model;
      }),
    );
    await writeFile(
      path.join(directory, "router-results.json"),
      JSON.stringify({
        tui,
        notices: getConfigNotices(directory),
        engine,
        model: classifier.model,
        single: single.facts.class,
        batch: batch.map((result) => result.facts.class),
        invalid: invalid.status,
        selected,
      }),
    );
    mark("done");
    return dispose;
  },
};
