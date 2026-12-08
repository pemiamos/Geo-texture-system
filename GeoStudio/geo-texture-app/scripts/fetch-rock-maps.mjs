import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { lstat, mkdir, mkdtemp, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const release = "rock-maps-2026-12-08";
const releaseSha256 = "badc5f4e1f0025d888a5811c8471669a3060a7554d9e6f0ef906415bd638eb73";
const study = fileURLToPath(new URL("../../rock-material-study/", import.meta.url));
const config = JSON.parse(await readFile(new URL("../src/config/rock-material-library.json", import.meta.url), "utf8"));
const maps = Object.entries(config).flatMap(([rock, { format, mapFormats }]) =>
  ["BaseColor", "NormalGL", "Roughness"].map(type => path.join(rock, `${rock}_${type}.${mapFormats?.[type] ?? format}`)));
const destination = path.join(study, "maps");

async function missingMaps(directory) {
  const missing = await Promise.all(maps.map(async map => {
    try {
      const stat = await lstat(path.join(directory, map));
      return stat.isFile() && stat.size > 0 ? null : map;
    } catch (error) {
      if (error.code === "ENOENT") return map;
      throw error;
    }
  }));
  return missing.filter(Boolean);
}

async function download(file) {
  const { getProxyForUrl } = await import("proxy-from-env");
  const { Agent, ProxyAgent, fetch } = await import("undici");
  const direct = new Agent();
  const proxies = new Map();
  const dispatcher = {
    dispatch(options, handler) {
      const proxy = getProxyForUrl(options.origin);
      if (!proxy) return direct.dispatch(options, handler);
      if (!proxies.has(proxy)) proxies.set(proxy, new ProxyAgent(proxy));
      return proxies.get(proxy).dispatch(options, handler);
    },
  };
  const url = process.env.ROCK_MAPS_URL ||
    `https://github.com/wery-oo/Geo-texture-system/releases/download/${release}/${release}.tar.gz`;
  const expected = process.env.ROCK_MAPS_SHA256?.trim().toLowerCase() ||
    (process.env.ROCK_MAPS_URL ? undefined : releaseSha256);

  try {
    const response = await fetch(url, { dispatcher, signal: AbortSignal.timeout(600_000) });
    if (!response.ok || !response.body) throw new Error(`Download returned HTTP ${response.status}`);
    const hash = createHash("sha256");
    const checksum = new Transform({ transform(chunk, _encoding, done) {
      hash.update(chunk);
      done(null, chunk);
    } });
    await pipeline(Readable.fromWeb(response.body), checksum, createWriteStream(file));
    const digest = hash.digest("hex");
    if (expected && expected !== digest) throw new Error(`Checksum mismatch: expected ${expected}, got ${digest}`);
    return digest;
  } finally {
    await Promise.all([direct, ...proxies.values()].map(agent => agent.destroy()));
  }
}

async function ensureMaps() {
  if (!(await missingMaps(destination)).length) return;
  await mkdir(study, { recursive: true });
  const staging = await mkdtemp(path.join(study, ".rock-maps-"));
  try {
    const file = path.join(staging, `${release}.tar.gz`);
    const digest = await download(file);
    execFileSync("tar", ["-xzf", file, "-C", staging]);
    const extracted = path.join(staging, "maps");
    if ((await missingMaps(extracted)).length) throw new Error("The archive lacks required rock maps");
    for (const map of await missingMaps(destination)) {
      const target = path.join(destination, map);
      await mkdir(path.dirname(target), { recursive: true });
      await rename(path.join(extracted, map), target);
    }
    console.log(`Rock maps ready (SHA256 ${digest})`);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

try {
  await ensureMaps();
} catch (error) {
  const detail = error.cause?.code ?? error.message;
  if (process.argv.includes("--optional")) {
    console.warn(`Rock maps unavailable (${detail}). Missing textures will use solid layer colors. Retry with npm run fetch:rock-maps when online.`);
  } else {
    console.error(`Rock maps could not be installed: ${detail}`);
    process.exitCode = 1;
  }
}
