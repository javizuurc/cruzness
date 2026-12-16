import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";

/** Split an optional YAML frontmatter block from a Markdown file. */
export function splitFrontmatter(markdown) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n?/.exec(markdown);
  return {
    metadata: (match ? parse(match[1]) : null) ?? {},
    content: (match ? markdown.slice(match[0].length) : markdown).replace(/^\r?\n+/, ""),
  };
}

/** List skill IDs under a directory; the directory name is the skill ID. */
export async function listSkillIds(directory, { optional = false } = {}) {
  const entries = await readdir(directory, { withFileTypes: true }).catch((error) => {
    if (optional && error.code === "ENOENT") return [];
    throw error;
  });
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

/** The router prompt already carries the exploration policy. */
export function filterRouterSkills(skills, routerEnabled) {
  return routerEnabled ? skills.filter(({ id }) => id !== "efficient-exploration") : skills;
}

/** Read every `<id>/SKILL.md` under a skills directory, sorted by id. */
export async function readSkills(directory, options) {
  const ids = await listSkillIds(directory, options);
  return Promise.all(
    ids.map(async (id) => {
      const file = path.join(directory, id, "SKILL.md");
      const { metadata, content } = splitFrontmatter(await readFile(file, "utf8"));
      if (typeof metadata.name !== "string" || typeof metadata.description !== "string") {
        throw new Error(`${file} must declare name and description`);
      }
      return {
        id,
        name: metadata.name,
        description: metadata.description,
        path: file,
        content,
        metadata,
      };
    }),
  );
}
