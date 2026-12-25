const fs = require("fs");
const path = require("path");

// node-pty (a fork dependency, for the subscription CLI sign-in) ships prebuilds for every
// platform. SignTool rejects the macOS ones, which fails a signed Windows build, and no
// target can load another's anyway.
function stripNodePtyPrebuilds(unpackedModulesDir, platform, archName) {
  const prebuildsDir = path.join(unpackedModulesDir, "node-pty", "prebuilds");
  if (!fs.existsSync(prebuildsDir)) return 0;

  const archs = archName === "universal" ? ["arm64", "x64"] : [archName];
  const keep = new Set(archs.map((arch) => `${platform}-${arch}`));
  const stale = fs
    .readdirSync(prebuildsDir)
    .filter((name) => /^(darwin|linux|win32)-[a-z0-9]+$/.test(name) && !keep.has(name));
  for (const name of stale) {
    fs.rmSync(path.join(prebuildsDir, name), { recursive: true, force: true });
  }
  if (stale.length > 0) {
    console.log(`  afterPack: stripped ${stale.length} non-target node-pty prebuilds`);
  }
  return stale.length;
}

module.exports = { stripNodePtyPrebuilds };
