const { createRequire } = require("node:module");
const requireRepo = createRequire(require("node:path").resolve(__dirname, "../../package.json"));
const test = require("node:test");
const assert = require("node:assert/strict");
const React = requireRepo("react");
const { createRoot } = requireRepo("react-dom/client");
const { createRendererServer, installBrowserGlobals, installHookDom, installMicCaptureGlobals } =
  requireRepo("./test/lib/rendererTestHarness");

// A Cloud note recording whose realtime-token request is refused used to toast
// the server's bare "Invalid session" / "Not authenticated" (#2427).

async function startWithResult(t, startResult, electronAPI = {}) {
  let root;
  t.after(async () => {
    if (root) await React.act(async () => root.unmount());
    delete globalThis.__signInToasts;
    delete globalThis.__signInRequests;
  });
  const noop = () => () => {};
  installBrowserGlobals(t, {
    window: {
      electronAPI: {
        checkSystemAudioAccess: async () => ({
          granted: true,
          status: "granted",
          mode: "native",
          strategy: "native",
        }),
        meetingTranscriptionStart: async () => startResult,
        onMeetingSystemAudioInterrupted: noop,
        onMeetingSystemAudioResumed: noop,
        onMeetingAutoEndRequested: noop,
        ...electronAPI,
      },
    },
  });
  installMicCaptureGlobals(t);
  const container = installHookDom(t);
  globalThis.__signInToasts = [];
  globalThis.__signInRequests = 0;
  const vite = await createRendererServer(t, {
    cachePrefix: "openwhispr-meeting-sign-in-toast-",
    mockModules: {
      "/ui/useToast": `
        // Stable across renders, as the real provider's are.
        const value = { toast: (props) => { globalThis.__signInToasts.push(props); return "1"; }, dismiss: () => {} };
        export const useToast = () => value;
      `,
      "/utils/requestSignIn": `export const requestSignIn = () => { globalThis.__signInRequests += 1; };`,
    },
  });
  const { default: Mount } = await vite.ssrLoadModule("/components/MeetingRecordingMount.tsx");
  const store = await vite.ssrLoadModule("/stores/meetingRecordingStore.ts");
  const { default: i18n } = await vite.ssrLoadModule("/i18n.ts");
  root = createRoot(container);
  await React.act(async () => root.render(React.createElement(Mount)));
  await React.act(async () =>
    store.startRecording({ noteId: null, noteTitle: null, folderId: null, autoEndEligible: false })
  );
  assert.equal(store.useMeetingRecordingStore.getState().isRecording, false);
  assert.equal(globalThis.__signInToasts.length, 1);
  return { toast: globalThis.__signInToasts[0], i18n, store };
}

for (const code of ["AUTH_EXPIRED", "AUTH_REQUIRED"]) {
  test(`${code}: the start failure explains the sign-in and offers it`, async (t) => {
    const { toast, i18n } = await startWithResult(t, {
      success: false,
      error: code === "AUTH_EXPIRED" ? "Invalid session" : "Not authenticated",
      code,
    });

    assert.ok(i18n.exists("notes.meeting.signInRequired"));
    assert.equal(toast.description, i18n.t("notes.meeting.signInRequired"));
    assert.equal(toast.actions.length, 1);
    assert.equal(toast.actions[0].label, i18n.t("common.signIn"));
    toast.actions[0].onClick();
    assert.equal(globalThis.__signInRequests, 1);
  });
}

test("any other start failure keeps its message and offers no sign-in", async (t) => {
  const { toast } = await startWithResult(t, {
    success: false,
    error: "Token request failed: 500",
    status: 500,
  });

  assert.equal(toast.description, "Token request failed: 500");
  assert.equal(toast.actions, undefined);
});

test("a session that expires mid-recording is explained without a Sign in action", async (t) => {
  // Signing in reloads the Control Panel, which would take a running recording with it.
  const { i18n, store } = await startWithResult(t, {
    success: false,
    error: "Token request failed: 500",
    status: 500,
  });
  await React.act(async () =>
    store.useMeetingRecordingStore.setState((state) => ({
      error: "signInExpired",
      errorNonce: state.errorNonce + 1,
    }))
  );

  const toast = globalThis.__signInToasts[1];
  assert.ok(i18n.exists("notes.meeting.signInExpired"));
  assert.equal(toast.description, i18n.t("notes.meeting.signInExpired"));
  assert.equal(toast.actions, undefined);
});

test("a Titanium sign-in started from the toast reports a failure at any step, once", async (t) => {
  let announce;
  let signIns = 0;
  const signedOut = { configured: true, signedIn: false, licensed: false, error: null };
  const { toast, i18n } = await startWithResult(
    t,
    { success: false, error: "Sign in", code: "TITANIUM_SIGN_IN_REQUIRED" },
    {
      titaniumAuthSignIn: async () => {
        signIns += 1;
        return { started: true };
      },
      titaniumAuthGetState: async () => signedOut,
      onTitaniumAuthChanged: (callback) => {
        announce = callback;
        return () => {};
      },
    }
  );
  const send = (state) => React.act(async () => announce({ ...signedOut, ...state }));
  const failures = () => globalThis.__signInToasts.slice(1).map((next) => next.description);
  assert.equal(toast.description, i18n.t("notes.meeting.titaniumSignInRequired"));

  await send({ error: "state_mismatch" });
  assert.deepEqual(failures(), [], "an attempt started elsewhere is not reported here");

  const expected = [];
  for (const error of ["browser_open_failed", "browser_open_failed", "exchange_unreachable"]) {
    await React.act(async () => toast.actions[0].onClick());
    await send({ pending: true });
    await send({ error });
    expected.push(i18n.t(`titaniumAccount.errors.${error}`));
    assert.deepEqual(failures(), expected);
  }
  assert.equal(signIns, 3);

  await React.act(async () => toast.actions[0].onClick());
  await send({ pending: true });
  await send({ signedIn: true, licensed: true });
  await send({ error: "no_pending_sign_in" });
  assert.deepEqual(failures(), expected, "a completed attempt is over");
});
