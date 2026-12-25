const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { createRendererServer, installBrowserGlobals } = require("../lib/rendererTestHarness");

// A profile copied from OpenWhispr can still say "signed in". The fork ships without the
// hosted cloud, so that flag must not unlock it.
async function loadSignedIn(t, hostedCloud) {
  const keys = ["VITE_OPENWHISPR_API_URL", "VITE_AUTH_URL"];
  const previous = keys.map((key) => process.env[key]);
  t.after(() =>
    keys.forEach((key, i) => {
      if (previous[i] === undefined) delete process.env[key];
      else process.env[key] = previous[i];
    })
  );
  for (const key of keys) process.env[key] = hostedCloud ? "https://cloud.test" : "";

  installBrowserGlobals(t, { initialStorage: { isSignedIn: "true" } });
  const vite = await createRendererServer(t, {
    cachePrefix: `edgeassistant-stale-sign-in-${hostedCloud}-`,
    resolveAlias: { "@": path.resolve(__dirname, "../../src") },
  });
  const { CLOUD_ENABLED } = await vite.ssrLoadModule("/config/forkRuntime.ts");
  assert.equal(CLOUD_ENABLED, hostedCloud, "precondition");
  const { useSettingsStore } = await vite.ssrLoadModule("/stores/settingsStore.ts");
  return useSettingsStore.getState().isSignedIn;
}

test("a leftover sign-in flag is ignored without the hosted cloud", async (t) => {
  assert.equal(await loadSignedIn(t, false), false);
});

test("the sign-in flag still counts with the hosted cloud", async (t) => {
  assert.equal(await loadSignedIn(t, true), true);
});
