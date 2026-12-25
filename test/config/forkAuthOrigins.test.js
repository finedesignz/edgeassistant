// The shipped fork config leaves the hosted cloud off. The test setup turns it on through
// VITE_* overrides, so these checks run in a child process without them.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..", "..");

function runWithoutOverrides(script, extraEnv = {}) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !key.startsWith("VITE_") && key !== "NODE_OPTIONS"
    )
  );
  const output = execFileSync(process.execPath, ["-e", script], {
    cwd: ROOT,
    env: { ...env, ...extraEnv },
    encoding: "utf8",
  });
  return JSON.parse(output);
}

const GUARD = `
  const { isTrustedAuthBridgeOrigin: trusted } = require("./src/helpers/oauthDeepLinkGuard");
  const origins = ["https://openwhispr.com", "https://www.openwhispr.com", "https://site.example", "null"];
  console.log(JSON.stringify(origins.filter((origin) => trusted(origin, ""))));
`;

test("no website may hand over a sign-in while the fork has no hosted site", () => {
  assert.deepEqual(runWithoutOverrides(GUARD, { VITE_SITE_URL: "" }), []);
});

test("only the configured website is trusted once there is one", () => {
  assert.deepEqual(runWithoutOverrides(GUARD, { VITE_SITE_URL: "https://site.example/" }), [
    "https://site.example",
  ]);
});

test("the renderer's auth address never falls back to upstream's server", () => {
  const resolved = runWithoutOverrides(`
    const { resolveRendererAuthUrl } = require("./src/helpers/authSessionUrl");
    console.log(JSON.stringify([true, false].map((isDevelopment) => resolveRendererAuthUrl({ isDevelopment }))));
  `);
  assert.deepEqual(resolved, ["", ""]);
});
