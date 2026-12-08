const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pipeline } = require("node:stream/promises");
const { Readable } = require("node:stream");

const tar = require("tar");
const compat = require("../../vendor/tar-node-gyp-compat");

async function makeArchive(root) {
  const src = path.join(root, "src", "node-v1");
  fs.mkdirSync(path.join(src, "include"), { recursive: true });
  fs.writeFileSync(path.join(src, "include", "node.h"), "// header\n");
  const archive = path.join(root, "headers.tar.gz");
  await tar.c({ file: archive, cwd: path.join(root, "src"), gzip: true }, ["node-v1"]);
  return archive;
}

test("extract() works as a stream sink, the way node-gyp pipes its download", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tar-compat-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const archive = await makeArchive(root);
  const out = path.join(root, "out");
  fs.mkdirSync(out);
  await pipeline(
    fs.createReadStream(archive),
    compat.extract({ cwd: out, strip: 1, filter: (p) => p.endsWith(".h") || !p.includes(".") })
  );
  assert.equal(fs.readFileSync(path.join(out, "include", "node.h"), "utf8"), "// header\n");
});

test("extract({ file }) still resolves as a promise", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tar-compat-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const archive = await makeArchive(root);
  const out = path.join(root, "out");
  fs.mkdirSync(out);
  await compat.extract({ file: archive, cwd: out, strip: 1 });
  assert.ok(fs.existsSync(path.join(out, "include", "node.h")));
});

test("a corrupt stream rejects instead of hanging", async () => {
  await assert.rejects(
    pipeline(
      Readable.from([Buffer.from("not a tar archive at all".repeat(40))]),
      compat.extract({ cwd: os.tmpdir() })
    ),
    Error
  );
});
