// Keep a bundled plugin's prompt hooks out of agents that do not need them.
export function excludeAgents(context, agents) {
  const excluded = new Set(agents);
  return {
    ...context,
    session: {
      ...context.session,
      hook: (name, callback, options) =>
        context.session.hook(
          name,
          name === "context" || name === "compaction"
            ? (event) => (excluded.has(event.agent) ? undefined : callback(event))
            : callback,
          options,
        ),
    },
  };
}

export async function registerBundledPlugins(context, plugins) {
  const { data } = await context.plugin.list();
  for (const plugin of plugins) {
    const standalone = data.some((entry) => {
      if (entry.id === plugin.id) return true;
      const target = entry.source?.target?.replace(/^-/, "");
      if (!target) return false;
      return target === plugin.package || target.startsWith(`${plugin.package}@`);
    });
    if (standalone) {
      throw new Error(
        `Remove the standalone ${plugin.package} plugin; CruzNess now loads it by default.`,
      );
    }
  }

  const cleanups = [];
  for (const plugin of plugins) {
    const cleanup = await plugin.setup(context);
    if (typeof cleanup === "function") cleanups.push(cleanup);
  }
  return async () => {
    for (const cleanup of cleanups.reverse()) await cleanup();
  };
}
