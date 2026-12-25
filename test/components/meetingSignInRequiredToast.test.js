const { createRequire } = require("node:module");
const requireRepo = createRequire(require("node:path").resolve(__dirname, "../../package.json"));
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const React = requireRepo("react");
const { createRoot } = requireRepo("react-dom/client");
const { createRendererServer, installBrowserGlobals, installHookDom, installMicCaptureGlobals } =
  requireRepo("./test/lib/rendererTestHarness");
const { TitaniumSession } = requireRepo("./src/helpers/titanium/titaniumSession");

// A Cloud note recording whose realtime-token request is refused used to toast
// the server's bare "Invalid session" / "Not authenticated" (#2427).

async function mountMeetingRecording(t, startResult, electronAPI = {}) {
  let root;
  t.after(async () => {
    if (root) await React.act(async () => root.unmount());
    delete globalThis.__signInToasts;
    delete globalThis.__signInRequests;
    delete globalThis.__openedSections;
    delete globalThis.__meetingLimitReached;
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
        openSettingsSection: async (section) => globalThis.__openedSections.push(section),
        onMeetingSystemAudioInterrupted: noop,
        onMeetingSystemAudioResumed: noop,
        onMeetingAutoEndRequested: noop,
        onMeetingLimitReached: (callback) => {
          globalThis.__meetingLimitReached = callback;
          return () => {};
        },
        ...electronAPI,
      },
    },
  });
  installMicCaptureGlobals(t);
  const container = installHookDom(t);
  globalThis.__signInToasts = [];
  globalThis.__signInRequests = 0;
  globalThis.__openedSections = [];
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
  return { i18n, store };
}

async function startWithResult(t, startResult, electronAPI) {
  const { i18n, store } = await mountMeetingRecording(t, startResult, electronAPI);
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

// The real session behind the renderer's sign-in calls, so its events and the toast are
// tested together. `browser` decides whether opening the browser works.
async function startWithTitanium(t, { signedIn = false } = {}) {
  const env = { browser: true, exchange: null, opened: [] };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "titanium-toast-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const session = new TitaniumSession({
    config: {
      portalUrl: "https://portal.test",
      appSlug: "app",
      keygenProductId: "p",
      publicKey: "k",
    },
    urlScheme: "app-test",
    filePath: path.join(dir, "session.bin"),
    encrypt: (text) => Buffer.from(text),
    decrypt: (data) => data.toString(),
    openExternal: async (url) => {
      if (!env.browser) throw new Error("no browser");
      env.opened.push(url);
    },
    fetchImpl: async () => {
      if (!env.exchange) throw new Error("offline");
      return { ok: true, status: 200, json: async () => env.exchange };
    },
  });
  // Signed in without a license: the server still refuses and the toast still shows.
  if (signedIn) session.session = { email: "a@b.test", licenseKey: null, signedInAt: "earlier" };
  let announce = () => {};
  session.on("changed", (state) => announce(state));
  const { toast, i18n } = await startWithResult(
    t,
    { success: false, error: "Sign in", code: "TITANIUM_SIGN_IN_REQUIRED" },
    {
      titaniumAuthSignIn: () => session.startSignIn(),
      titaniumAuthGetState: async () => session.getState(),
      onTitaniumAuthChanged: (callback) => {
        announce = callback;
        return () => {};
      },
    }
  );
  assert.equal(toast.description, i18n.t("notes.meeting.titaniumSignInRequired"));
  const callbackUrl = (state) => {
    const url = new URL(new URL(env.opened.at(-1)).searchParams.get("return_url"));
    if (state) url.searchParams.set("state", state);
    url.searchParams.set("act", "act_1");
    return url.toString();
  };
  return {
    env,
    session,
    act: (run) => React.act(async () => void (await run())),
    callback: (state) => session.handleCallback(callbackUrl(state)),
    clickLast: () => globalThis.__signInToasts.at(-1).actions[0].onClick(),
    failures: () => globalThis.__signInToasts.slice(1).map((next) => next.description),
    text: (code) => i18n.t(`titaniumAccount.errors.${code}`),
  };
}

for (const signedIn of [false, true]) {
  test(`every failed Titanium sign-in is reported with a retry (already signed in: ${signedIn})`, async (t) => {
    const h = await startWithTitanium(t, { signedIn });
    h.env.browser = false;
    await h.act(h.clickLast);
    assert.deepEqual(h.failures(), [h.text("browser_open_failed")]);
    await h.act(h.clickLast);
    assert.deepEqual(h.failures(), Array(2).fill(h.text("browser_open_failed")));

    h.env.browser = true;
    await h.act(h.clickLast);
    await h.act(() => h.callback("stale-tab"));
    assert.equal(h.failures().at(-1), h.text("state_mismatch"));
    await h.act(() => h.callback());
    assert.equal(h.failures().at(-1), h.text("exchange_unreachable"), "the attempt went on");
    assert.equal(h.failures().length, 4);

    h.env.exchange = { email: "a@b.test", appSlug: "app", licenseKey: null };
    await h.act(h.clickLast);
    await h.act(() => h.callback());
    assert.equal(h.session.getState().error, null);
    h.env.browser = false;
    await h.act(() => h.session.startSignIn());
    assert.equal(h.failures().length, 4, "a completed attempt is over");
  });
}

test("a Titanium sign-in started elsewhere is not reported by the meeting toast", async (t) => {
  const h = await startWithTitanium(t);
  h.env.browser = false;
  await h.act(() => h.session.startSignIn());
  assert.deepEqual(h.failures(), []);

  h.env.browser = true;
  await h.act(h.clickLast); // abandoned in the browser
  h.env.browser = false;
  await h.act(() => h.session.startSignIn());
  assert.equal(h.session.getState().error, "browser_open_failed");
  assert.deepEqual(h.failures(), []);
});

test("exhausted connection retries while the note isn't open toast the translated notice without Sign in", async (t) => {
  const { toast, i18n } = await startWithResult(t, {
    success: false,
    code: "MEETING_CONNECTION_RETRIES_EXHAUSTED",
    error: "OpenAI Realtime connection timeout",
  });

  assert.ok(i18n.exists("notes.editor.connectionStartFailed"));
  assert.equal(toast.description, i18n.t("notes.editor.connectionStartFailed"));
  assert.equal(toast.actions, undefined);
});

test("a meeting refused over the monthly limit explains it and offers only plans", async (t) => {
  const { toast, i18n } = await startWithResult(t, {
    success: false,
    error: "Monthly meeting transcription limit reached",
    code: "MEETING_LIMIT_REACHED",
    status: 429,
  });

  assert.ok(i18n.exists("notes.meeting.meetingLimitReached"));
  assert.equal(toast.description, i18n.t("notes.meeting.meetingLimitReached"));
  assert.deepEqual(
    toast.actions.map((action) => action.label),
    [i18n.t("sidebar.viewPlans")]
  );
  toast.actions[0].onClick();
  assert.deepEqual(globalThis.__openedSections, ["plansBilling"]);
});

test("the meeting that used up the month's cloud hours is followed by a notice offering only plans", async (t) => {
  const { i18n } = await mountMeetingRecording(t);
  await React.act(async () => globalThis.__meetingLimitReached());

  const [toast] = globalThis.__signInToasts;
  assert.ok(i18n.exists("notes.meeting.meetingHoursUsedUp.title"));
  assert.equal(toast.title, i18n.t("notes.meeting.meetingHoursUsedUp.title"));
  assert.equal(toast.description, i18n.t("notes.meeting.meetingHoursUsedUp.description"));
  assert.equal(toast.variant, undefined);
  assert.deepEqual(
    toast.actions.map((action) => action.label),
    [i18n.t("sidebar.viewPlans")]
  );
  toast.actions[0].onClick();
  assert.deepEqual(globalThis.__openedSections, ["plansBilling"]);
});
