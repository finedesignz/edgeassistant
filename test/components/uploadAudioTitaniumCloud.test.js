const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { createRoot } = require("react-dom/client");
const fork = require("../../src/config/fork.config.json");
const {
  createRendererServer,
  installBrowserGlobals,
  installHookDom,
} = require("../lib/rendererTestHarness");

function hasProp(node, name) {
  if (node == null || typeof node !== "object") return false;
  if (Array.isArray(node)) return node.some((child) => hasProp(child, name));
  return !!node.props && (name in node.props || hasProp(node.props.children, name));
}

// EdgeAssistant cloud is saved as self-hosted with a blank server URL, which used to read
// as "no provider" and hide the upload form.
test("the upload form is offered after picking EdgeAssistant cloud", async (t) => {
  installBrowserGlobals(t);
  const container = installHookDom(t);
  const vite = await createRendererServer(t, {
    cachePrefix: "ow-upload-titanium-cloud-",
    mockModules: {
      "/ui/useToast": "export const useToast = () => ({ toast: () => {} });",
      "/hooks/useAuth": `export const useAuth = () => ({ isSignedIn: false, user: null });`,
      "/hooks/useUsage": `export const useUsage = () => null;`,
      "/lib/auth": `export const withSessionRefresh = fn => fn();`,
      "/utils/generateTitle": `export const generateNoteTitle = async () => "";`,
    },
  });
  const { default: i18n } = await vite.ssrLoadModule("/i18n.ts");
  await i18n.changeLanguage("en");
  const { default: UploadAudioView } = await vite.ssrLoadModule(
    "/components/notes/UploadAudioView.tsx"
  );
  const { useSettingsStore } = await vite.ssrLoadModule("/stores/settingsStore.ts");
  const { titaniumEngineSettings } =
    await import("../../src/helpers/titanium/titaniumOnboardingPolicy.js");
  let tree;
  function Harness() {
    tree = UploadAudioView({ onNoteCreated() {} });
    return null;
  }
  const formOffered = () => hasProp(tree, "handleBrowse");
  const root = createRoot(container);
  try {
    await React.act(async () => root.render(React.createElement(Harness)));
    await React.act(async () =>
      useSettingsStore
        .getState()
        .setCloudTranscriptionForAllScopes(titaniumEngineSettings(fork.DEFAULT_STT))
    );
    assert.equal(useSettingsStore.getState().uploadRemoteTranscriptionUrl, "", "precondition");
    assert.equal(formOffered(), true);

    // Another server's leftover address doesn't stand in for a missing self-hosted URL.
    await React.act(async () =>
      useSettingsStore
        .getState()
        .setUploadCloudTranscriptionBaseUrl("https://stt.titaniumlabs.us.evil.example/v1")
    );
    assert.equal(formOffered(), false);
  } finally {
    await React.act(async () => root.unmount());
  }
});
