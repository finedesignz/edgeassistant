const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

// ipcHandlers.js needs Electron to load, so pin the privacy contract on the
// source: every recording written under os.tmpdir() is owner-only (0o600).
const source = fs.readFileSync(path.join(__dirname, "../../src/helpers/ipcHandlers.js"), "utf8");

test("temp audio files are created owner-only", () => {
  const writes = [
    // Meeting audio kept for speaker labels, microphone and system.
    /createWriteStream\(path\.join\(getUserTempDir\(\), name\),\s*\{\s*mode:\s*0o600\s*\}\)/,
    // A recording split into chunks for upload.
    /writeFileSync\(inputPath,\s*buffer,\s*\{\s*flag:\s*"wx",\s*mode:\s*0o600\s*\}\)/,
    // A voice draft.
    /openSync\(tempPath,\s*"wx",\s*0o600\)/,
  ];
  for (const re of writes) assert.match(source, re);
  // No other stream is opened: a new one has to be added above.
  assert.equal(source.match(/createWriteStream\(/g).length, 1);
});
