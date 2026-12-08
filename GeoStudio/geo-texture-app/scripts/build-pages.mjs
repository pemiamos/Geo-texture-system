import { spawnSync } from "node:child_process";
import { copyFile, cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import nextEnv from "@next/env";

const app = fileURLToPath(new URL("../", import.meta.url));
nextEnv.loadEnvConfig(app);

if (!/^pk\./.test(process.env.NEXT_PUBLIC_MAPBOX_TOKEN ?? "")) {
  throw new Error("Configure a public NEXT_PUBLIC_MAPBOX_TOKEN for the Pages build.");
}

const maps = spawnSync(process.execPath, [path.join(app, "scripts", "fetch-rock-maps.mjs")], { stdio: "inherit" });
if (maps.error) throw maps.error;
if (maps.status !== 0) throw new Error("The Pages build requires a complete rock material library.");

const cache = path.join(app, ".next", "pages-build");
await mkdir(cache, { recursive: true });
const staging = await mkdtemp(path.join(cache, "geostudio-pages-"));
const source = path.join(app, "src");
const api = path.join(source, "app", "api");
const output = path.join(app, "out");
const previous = path.join(staging, "previous-out");

try {
  await Promise.all([
    cp(source, path.join(staging, "src"), { recursive: true, filter: file => file !== api }),
    cp(path.join(app, "public"), path.join(staging, "public"), { recursive: true }),
    copyFile(path.join(app, "package.json"), path.join(staging, "package.json")),
    copyFile(path.join(app, "tsconfig.json"), path.join(staging, "tsconfig.json")),
    writeFile(path.join(staging, "next.config.mjs"), `export default ${JSON.stringify({
      output: "export",
      trailingSlash: true,
      turbopack: { root: app },
    })};\n`),
  ]);

  const config = JSON.parse(await readFile(path.join(source, "config", "rock-material-library.json"), "utf8"));
  const materialRoot = path.join(staging, "public", "rock-materials");
  await Promise.all(Object.entries(config).map(async ([rock, { format, mapFormats }]) => {
    const target = path.join(materialRoot, rock);
    await mkdir(target, { recursive: true });
    await Promise.all(["BaseColor", "NormalGL", "Roughness"].map(map => {
      const file = `${rock}_${map}.${mapFormats?.[map] ?? format}`;
      return copyFile(path.join(app, "..", "rock-material-study", "maps", rock, file), path.join(target, file));
    }));
  }));

  const build = spawnSync(process.execPath, [path.join(app, "node_modules", "next", "dist", "bin", "next"), "build"], {
    cwd: staging,
    env: { ...process.env, NODE_ENV: "production", NEXT_PUBLIC_GEOSTUDIO_STATIC: "1" },
    stdio: "inherit",
  });
  if (build.error) throw build.error;
  if (build.status !== 0) throw new Error(`Next.js export failed (${build.status ?? build.signal})`);

  let hadPrevious = false;
  try {
    await rename(output, previous);
    hadPrevious = true;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  try {
    await rename(path.join(staging, "out"), output);
  } catch (error) {
    if (hadPrevious) await rename(previous, output);
    throw error;
  }
  console.log(`Cloudflare Pages build ready in ${output}`);
} finally {
  if (path.dirname(staging) === cache) await rm(staging, { recursive: true, force: true });
}
