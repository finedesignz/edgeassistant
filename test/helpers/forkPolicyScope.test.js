const test = require("node:test");
const assert = require("node:assert/strict");
const { createEffectivePolicyManager } = require("../../src/helpers/effectivePolicyManager");
const { productPolicyState, productOperationAllowed } = require("../../src/helpers/productPolicy");
const {
  guestPolicyScope,
  withoutAccountRequirement,
} = require("../../src/helpers/forkPolicyScope");
const { normalizeDeviceValues } = require("../../src/helpers/managedDevicePolicy");
const rules = require("../../src/stores/policyRules.ts");

const manager = (device, scope = guestPolicyScope(7)) =>
  createEffectivePolicyManager({
    devicePolicy: withoutAccountRequirement({
      getSnapshot: () => device,
      subscribe: () => () => {},
    }),
    workspacePolicyManager: {
      heldPolicy: () => assert.fail("a build without the cloud has no workspace policy"),
      getPolicy: () => assert.fail("a build without the cloud has no workspace policy"),
    },
    getScope: () => scope,
  });
const ABSENT = { status: "absent", managed: false, policy: null, requireSignIn: false };

test("without the hosted cloud every request is an unmanaged guest's, whatever token is stored", async () => {
  const snapshot = await manager(ABSENT).getPolicy({});
  assert.equal(snapshot.success, true);
  assert.equal(snapshot.status, "unmanaged");
  assert.equal(snapshot.accountId, null);
  assert.equal(
    rules.isTranscriptionSelectionAllowed(productPolicyState(snapshot, "1.0.0"), {
      mode: "providers",
      provider: "custom",
    }),
    true
  );
  assert.equal(productOperationAllowed(snapshot, "1.0.0", "agent-web-search"), true);
});

test("a device policy keeps its restrictions but cannot demand an OpenWhispr account", async () => {
  const device = normalizeDeviceValues({ RequireSignIn: true, DisableMeetingRecording: true });
  assert.equal(device.requireSignIn, true);
  const snapshot = await manager(device).getPolicy({});
  assert.equal(snapshot.success, true, snapshot.code);
  assert.equal(snapshot.requireSignIn, false);
  assert.equal(snapshot.policy.features.meetingRecordingEnabled, false);
});

test("the upload channel is refused only when neither route it serves is allowed", () => {
  const snapshot = (allowedModes, allowedByokProviders) => {
    const device = normalizeDeviceValues({ DisableMeetingRecording: true });
    const policy = structuredClone(device.policy);
    Object.assign(policy.transcription, { allowedModes, allowedByokProviders });
    return { success: true, managed: true, status: "managed", policy };
  };
  const allowed = (...args) =>
    productOperationAllowed(snapshot(...args), "99.0.0", "proxy-stt-upload");
  assert.equal(allowed(["providers"], ["custom"]), true);
  assert.equal(allowed(["self-hosted"], []), true);
  assert.equal(allowed(["providers"], ["groq"]), false);
  assert.equal(allowed(["local"], []), false);
});
