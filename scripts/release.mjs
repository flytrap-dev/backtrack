import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join } from "node:path";

const REPO = "flytrap-dev/backtrack";
const KEY = join(homedir(), ".tauri", "backtrack.key");
const TARGET = join(process.cwd(), "src-tauri", "target", "publish");

const CARGO_HOME = process.env.CARGO_HOME ?? join(homedir(), ".cargo");

const read = (command, ...args) => execFileSync(command, args, { encoding: "utf8" }).trim();
const run = (command, ...args) => execFileSync(command, args, { stdio: "inherit" });
const stop = (reason) => {
  console.error(reason);
  process.exit(1);
};

const notes = process.argv.slice(2).join(" ").trim();
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const tag = `v${version}`;

if (!notes) stop('Say what changed: npm run release -- "Fixed the thing"');
if (!existsSync(KEY)) stop(`The signing key is missing: ${KEY}`);
if (read("git", "status", "--porcelain")) stop("Commit your changes first.");
if (read("git", "ls-remote", "--tags", "origin", tag)) stop(`${tag} is already released. Run: npm version patch --no-git-tag-version`);

const hidden = [[homedir(), "home"], [process.cwd(), "backtrack"], [CARGO_HOME, "cargo"]];
const rustFlags = hidden.map(([path, name]) => `--remap-path-prefix=${path}=${name}`).join("\x1f");

function privateDetails(file) {
  const data = readFileSync(file);
  const texts = [data.toString("latin1"), data.toString("utf16le"), data.subarray(1).toString("utf16le")].map((text) => text.toLowerCase().replaceAll("/", "\\"));
  const secrets = [homedir(), hostname(), read("git", "config", "--global", "user.email")].filter(Boolean).map((secret) => secret.toLowerCase());
  return secrets.some((secret) => texts.some((text) => text.includes(secret)));
}

const build = spawnSync("npx tauri build --config src-tauri/release.conf.json", {
  shell: true,
  stdio: "inherit",
  env: {
    ...process.env,
    CARGO_TARGET_DIR: TARGET,
    CARGO_ENCODED_RUSTFLAGS: rustFlags,
    TAURI_SIGNING_PRIVATE_KEY: readFileSync(KEY, "utf8"),
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "",
  },
});
if (build.status !== 0) stop("The build failed. Nothing was released.");

const folder = join(TARGET, "release", "bundle", "nsis");
const setup = `Backtrack_${version}_x64-setup.exe`;
const manifest = join(folder, "latest.json");
writeFileSync(manifest, JSON.stringify({
  version,
  notes,
  pub_date: new Date().toISOString(),
  platforms: {
    "windows-x86_64": {
      signature: readFileSync(join(folder, `${setup}.sig`), "utf8"),
      url: `https://github.com/${REPO}/releases/download/${tag}/${setup}`,
    },
  },
}, null, 2));

for (const file of [join(TARGET, "release", "backtrack.exe"), join(folder, setup), manifest]) {
  if (privateDetails(file)) stop(`${file} contains private details. Nothing was released.`);
}

run("git", "push", "origin", "HEAD");
run("gh", "release", "create", tag, join(folder, setup), manifest, "--repo", REPO, "--target", read("git", "rev-parse", "HEAD"), "--title", `Backtrack ${version}`, "--notes", notes);
