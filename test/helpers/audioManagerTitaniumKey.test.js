const test = require("node:test");
const assert = require("node:assert/strict");
const { loadAudioManager } = require("./harness/audioManager");
const { DEFAULT_STT } = require("../../src/config/fork.config.json");

test("dictation picks the key by the address it is sent to", async (t) => {
  const settingsKey = "__titaniumKeySettings";
  const { createManager } = await loadAudioManager(t, {
    cachePrefix: "titanium-key-test-",
    settingsKey,
    settings: {
      cloudTranscriptionMode: "byok",
      cloudTranscriptionProvider: "custom",
      customTranscriptionApiKey: "sk-other",
    },
  });
  let license = "key/license.sig";
  // Main hands the license out for https addresses only.
  globalThis.window.electronAPI.getTitaniumServiceKey = async (url) =>
    url.startsWith("https://") ? license : null;
  const keyFor = (baseUrl) => {
    globalThis[settingsKey].cloudTranscriptionBaseUrl = baseUrl;
    return createManager({ cachedApiKey: null, cachedApiKeyProvider: null }).getAPIKey();
  };

  assert.equal(await keyFor(DEFAULT_STT.baseUrl), "key/license.sig");
  // Saved without a scheme, it is still contacted over https.
  assert.equal(await keyFor(DEFAULT_STT.baseUrl.replace("https://", "")), "key/license.sig");
  assert.equal(await keyFor("https://stt.example.test/v1"), "sk-other");
  license = null;
  assert.equal(await keyFor(DEFAULT_STT.baseUrl), null);
});
