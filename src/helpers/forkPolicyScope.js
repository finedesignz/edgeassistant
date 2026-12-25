// Fork: a build without the hosted OpenWhispr cloud has no organization policy to look
// up. Every request is a guest's, and only the policy set on this computer applies.

/** The policy identity of a build with no hosted account, whatever credentials are stored. */
function guestPolicyScope(authGeneration) {
  return { accountId: null, authGeneration, authenticated: false };
}

/**
 * The device policy without its sign-in requirement. That names an OpenWhispr account,
 * which this build cannot offer, so enforcing it would lock the app for good. Its other
 * restrictions still apply.
 */
function withoutAccountRequirement(devicePolicy) {
  return {
    getSnapshot: () => ({ ...devicePolicy.getSnapshot(), requireSignIn: false }),
    subscribe: (listener) => devicePolicy.subscribe(listener),
  };
}

module.exports = { guestPolicyScope, withoutAccountRequirement };
