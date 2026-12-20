import { readdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const args = process.argv.slice(2);
function option(name, fallback) {
  const index = args.indexOf(name);
  return index < 0 ? fallback : args[index + 1];
}

const runsDir = path.resolve(option("--runs-dir", path.join(os.homedir(), ".autofa", "runs")));
const pattern = option("--pattern", "inject");
const thresholdValue = Number(option("--threshold", "1"));
if (!Number.isInteger(thresholdValue) || thresholdValue < 1) {
  console.error("--threshold must be a positive integer");
  process.exitCode = 2;
} else {
  async function filesIn(directory) {
    const entries = await readdir(directory, { withFileTypes: true });
    const nested = await Promise.all(
      entries.map((entry) => {
        const fullPath = path.join(directory, entry.name);
        return entry.isDirectory()
          ? filesIn(fullPath)
          : /\.(jsonl|json)$/i.test(entry.name)
            ? [fullPath]
            : [];
      }),
    );
    return nested.flat();
  }

  try {
    const files = await filesIn(runsDir);
    let count = 0;
    // shortcut: heurística sobre el registro serializado; sustituir por filtro de taxonomía cuando haya una salida real de AutoFA.
    for (const file of files) {
      const contents = await readFile(file, "utf8");
      const records = file.endsWith(".jsonl")
        ? contents
            .split(/\r?\n/)
            .filter(Boolean)
            .map((line) => JSON.parse(line))
        : [JSON.parse(contents)];
      for (const record of records) {
        const serialized = JSON.stringify(record);
        if (serialized.toLowerCase().includes(pattern.toLowerCase())) {
          count += 1;
          console.log(`${file}: ${serialized.slice(0, 180)}`);
        }
      }
    }
    if (!files.length) console.warn(`No JSON/JSONL run files found in ${runsDir}.`);
    console.log(`Matching records: ${count}`);
    process.exitCode = count >= thresholdValue ? 1 : 0;
  } catch (error) {
    if (error.code === "ENOENT") {
      console.warn(`Runs directory does not exist: ${runsDir}`);
      process.exitCode = 0;
    } else {
      console.error(error.message);
      process.exitCode = 2;
    }
  }
}
