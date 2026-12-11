import { spawnSync } from "node:child_process";
import { cp, mkdir, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const destination = new URL("./dist/", import.meta.url);
const source = new URL("./src/", import.meta.url);
const files = await readdir(source);
for (const name of files.filter(name => name.endsWith(".js"))) {
  const result = spawnSync(process.execPath, ["--check", fileURLToPath(new URL(name, source))], {
    stdio: "inherit",
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
await mkdir(destination, { recursive: true });
await cp(source, destination, { recursive: true });
console.log("Built dist/index.html");
