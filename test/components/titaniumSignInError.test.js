const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { createRendererServer, installBrowserGlobals } = require("../lib/rendererTestHarness");

// Every place that offers Titanium sign-in must say why it failed and offer another try.
const SURFACES = [
  {
    module: "/components/AuthenticationStep.tsx",
    props: { onAuthComplete() {}, onNeedsVerification() {} },
  },
  { module: "/components/TitaniumEnginePanel.tsx" },
  { module: "/components/settings/TitaniumAccountSection.tsx" },
  {
    module: "/components/onboarding/SetupChoiceStep.tsx",
    props: {
      isSignedIn: false,
      agentAllowed: true,
      onSelect() {},
      onSelectTitanium() {},
      onRequestAuthentication() {},
    },
  },
];
const SIGNED_OUT = {
  configured: true,
  signedIn: false,
  licensed: false,
  license: null,
  reason: "signed_out",
  pending: false,
  error: null,
};
const FAILURE = "titaniumAccount.errors.browser_open_failed";

test("each sign-in surface shows a failure and keeps its button usable", async (t) => {
  installBrowserGlobals(t);
  t.after(() => delete globalThis.__titaniumAuth);
  const vite = await createRendererServer(t, {
    cachePrefix: "edgeassistant-titanium-sign-in-error-",
    noExternal: ["react-i18next"],
    resolveAlias: { "@": path.resolve(__dirname, "../../src") },
    mockModules: {
      "react-i18next": `
        const t = (key) => key;
        export function useTranslation() { return { t, i18n: { language: "en" } }; }
        export const initReactI18next = { type: "3rdParty", init() {} };
      `,
      // As in a shipped fork build: no hosted cloud account, Titanium only.
      "/lib/auth": `
        export const authClient = null;
        export const AUTH_URL = "";
        export const signInWithSocial = () => {};
        export const signInWithSSO = () => {};
        export const updateLastSignInTime = () => {};
      `,
      "/hooks/useAuth": `
        export const useAuth = () => ({ isSignedIn: false, isLoaded: true, user: null });
      `,
      "/hooks/useTitaniumAuth": `
        export const useTitaniumAuth = () => ({ ...globalThis.__titaniumAuth, signIn() {} });
      `,
    },
  });
  for (const { module, props } of SURFACES) {
    const { default: Surface } = await vite.ssrLoadModule(module);
    const render = (state) => {
      globalThis.__titaniumAuth = { ...SIGNED_OUT, ...state };
      return renderToStaticMarkup(React.createElement(Surface, props));
    };
    assert.ok(!render({}).includes("titaniumAccount.errors."), `${module}: no failure`);
    assert.ok(render({ error: "browser_open_failed" }).includes(FAILURE), `${module}: failure`);
    // Nothing tells the renderer when a pending attempt runs out, so the button stays live.
    const again = render({ pending: true }).match(
      /<button[^>]*>(?:(?!<\/button>).)*titaniumAccount\.signInAgain/s
    );
    assert.ok(again, `${module}: another try`);
    assert.doesNotMatch(again[0], /\sdisabled=/, module);
  }
});
