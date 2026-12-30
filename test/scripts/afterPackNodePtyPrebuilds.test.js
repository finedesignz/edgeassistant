const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { stripNodePtyPrebuilds } = require("../../scripts/lib/node-pty-prebuilds");

const ALL = ["darwin-arm64", "darwin-x64", "win32-arm64", "win32-x64"];

function makeModulesDir(t, prebuilds = ALL) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "afterpack-pty-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const prebuildsDir = path.join(dir, "node-pty", "prebuilds");
  for (const name of prebuilds) {
    fs.mkdirSync(path.join(prebuildsDir, name), { recursive: true });
    fs.writeFileSync(path.join(prebuildsDir, name, "pty.node"), name);
  }
  return { dir, list: () => fs.readdirSync(prebuildsDir).sort() };
}

// SignTool rejects a Mach-O pty.node, which fails every signed Windows build.
test("a Windows build keeps only its own node-pty prebuild", (t) => {
  const { dir, list } = makeModulesDir(t);
  assert.equal(stripNodePtyPrebuilds(dir, "win32", "x64"), 3);
  assert.deepEqual(list(), ["win32-x64"]);
});

test("a universal macOS build keeps both macOS prebuilds", (t) => {
  const { dir, list } = makeModulesDir(t);
  assert.equal(stripNodePtyPrebuilds(dir, "darwin", "universal"), 2);
  assert.deepEqual(list(), ["darwin-arm64", "darwin-x64"]);
});

test("anything that is not a platform's prebuild is left alone", (t) => {
  const { dir, list } = makeModulesDir(t, ["darwin-x64", "win32-x64", "linux-x64.notes", "shared"]);
  assert.equal(stripNodePtyPrebuilds(dir, "win32", "x64"), 1);
  assert.deepEqual(list(), ["linux-x64.notes", "shared", "win32-x64"]);
});

test("a build without node-pty is left alone", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "afterpack-pty-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.equal(stripNodePtyPrebuilds(dir, "win32", "x64"), 0);
});

test("the packaging hook strips the prebuilds before it signs", () => {
  const source = fs.readFileSync(path.join(__dirname, "../../scripts/afterPack.js"), "utf8");
  const hook = source.slice(source.indexOf("exports.default ="));
  const strip = hook.indexOf("stripNodePtyPrebuilds(");
  assert.ok(strip > 0, "afterPack calls stripNodePtyPrebuilds");
  assert.ok(strip < hook.indexOf("signWindowsNativeModules("), "before signing");
});
