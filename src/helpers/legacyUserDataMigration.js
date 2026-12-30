// First-launch migration from an existing OpenWhispr install (BRAND-03).
//
// Titanium Whisper has its own app id, so Electron gives it a new userData folder and
// an OpenWhispr user would start from scratch. On the first launch (the new folder
// does not exist yet) we copy the newest legacy folder into place: settings (.env and
// localStorage), history and notes (SQLite), encrypted keys (secure-keys plus the
// "Local State" file holding their safeStorage key), connector logins and downloads
// that live under userData. The legacy folder is never modified, so OpenWhispr keeps
// working side by side. Models live in ~/.cache/openwhispr and need no copy.
const fs = require("fs");
const os = require("os");
const path = require("path");

const MARKER = ".migrated-from.json";
const PENDING_SUFFIX = ".migration-pending";

// Chromium/Electron runtime state that must not be copied: singleton locks of a
// possibly running OpenWhispr, and caches that are rebuilt on demand.
const SKIP_NAMES = new Set([
  "SingletonLock",
  "SingletonSocket",
  "SingletonCookie",
  "lockfile",
  "Cache",
  "Code Cache",
  "GPUCache",
  "DawnCache",
  "DawnGraphiteCache",
  "DawnWebGPUCache",
  "GrShaderCache",
  "ShaderCache",
  "Crashpad",
  "logs",
]);

// The newest legacy folder, null when there is none, undefined when one could not be read.
function newestLegacyDir(appDataDir, legacyNames, fsImpl) {
  let best = null;
  let unreadable = false;
  for (const name of legacyNames || []) {
    const dir = path.join(appDataDir, name);
    let stat;
    try {
      stat = fsImpl.statSync(dir);
    } catch (error) {
      if (error?.code !== "ENOENT") unreadable = true;
      continue;
    }
    if (!stat.isDirectory()) continue;
    if (!best || stat.mtimeMs > best.mtimeMs) best = { dir, name, mtimeMs: stat.mtimeMs };
  }
  return best ?? (unreadable ? undefined : null);
}

// This runs before the app takes its single-instance lock, so a second launch (a sign-in
// link, a tray command) gets here while the first still uses the profile. On macOS and
// Linux Chromium keeps the lock as a link named <host>-<pid>; Windows refuses the rename.
function profileInUse(dir, fsImpl) {
  if (process.platform === "win32") return false;
  let owner;
  try {
    owner = fsImpl.readlinkSync(path.join(dir, "SingletonLock"));
  } catch (error) {
    // Only a missing lock shows that nothing runs.
    return error.code !== "ENOENT";
  }
  try {
    const [, host, pid] = /^(.*)-(\d+)$/.exec(owner) || [];
    // Another machine's lock, on a shared home folder, cannot be checked. If it is stale
    // the app replaces it when it starts, and the launch after that retries.
    if (host !== os.hostname()) return true;
    process.kill(Number(pid), 0);
    return true;
  } catch (error) {
    return error.code !== "ESRCH";
  }
}

/**
 * Copy the newest legacy userData folder into `targetDir` when `targetDir` does not exist.
 * Returns { migrated: boolean, from?: string, reason?: string }. Never throws: a failed
 * copy removes the partial target so the next launch retries, and the app starts fresh.
 */
function migrateLegacyUserData({
  appDataDir,
  targetDir,
  legacyNames,
  fsImpl = fs,
  now = () => new Date(),
}) {
  if (!appDataDir || !targetDir) return { migrated: false, reason: "no_paths" };
  const pendingFlag = `${targetDir}${PENDING_SUFFIX}`;
  // A previous launch's copy failed and the app then started with a fresh profile: retry.
  const isRetry = fsImpl.existsSync(targetDir);
  if (
    isRetry &&
    (!fsImpl.existsSync(pendingFlag) || fsImpl.existsSync(path.join(targetDir, MARKER)))
  ) {
    return { migrated: false, reason: "target_exists" };
  }
  if (isRetry && profileInUse(targetDir, fsImpl)) return { migrated: false, reason: "in_use" };

  const legacy = newestLegacyDir(appDataDir, legacyNames, fsImpl);
  if (legacy === undefined) {
    // Present but unreadable (locked, permissions): the next launch tries again.
    const error = "legacy folder could not be read";
    try {
      fsImpl.writeFileSync(pendingFlag, JSON.stringify({ error }));
    } catch {}
    return { migrated: false, reason: "copy_failed", error };
  }
  if (!legacy) {
    try {
      fsImpl.rmSync(pendingFlag, { force: true });
    } catch {}
    return { migrated: false, reason: "no_legacy" };
  }
  if (path.resolve(legacy.dir) === path.resolve(targetDir)) {
    return { migrated: false, reason: "same_dir" };
  }

  const staging = `${targetDir}.migrating`;
  let setAside = null;
  try {
    fsImpl.rmSync(staging, { recursive: true, force: true });
    fsImpl.cpSync(legacy.dir, staging, {
      recursive: true,
      errorOnExist: false,
      force: true,
      filter: (src) => !SKIP_NAMES.has(path.basename(src)),
    });
    fsImpl.writeFileSync(
      path.join(staging, MARKER),
      JSON.stringify({ from: legacy.dir, at: now().toISOString() }, null, 2)
    );
    // Rename last, so a crash mid-copy never leaves a half-migrated profile in place.
    // The profile in use is set aside (never deleted) only once its replacement is ready.
    if (isRetry) {
      // The copy can take minutes: the app may have started meanwhile.
      if (profileInUse(targetDir, fsImpl)) {
        fsImpl.rmSync(staging, { recursive: true, force: true });
        return { migrated: false, reason: "in_use" };
      }
      const aside = `${targetDir}.unmigrated-${now().getTime()}`;
      fsImpl.renameSync(targetDir, aside);
      setAside = aside;
    }
    fsImpl.renameSync(staging, targetDir);
    try {
      fsImpl.rmSync(pendingFlag, { force: true });
    } catch {}
    return { migrated: true, from: legacy.dir };
  } catch (error) {
    if (setAside) {
      try {
        fsImpl.renameSync(setAside, targetDir);
      } catch {}
    }
    try {
      fsImpl.rmSync(staging, { recursive: true, force: true });
    } catch {}
    // Remember the failure so the next launch retries, even though this launch
    // goes on to create a fresh profile at targetDir.
    try {
      fsImpl.writeFileSync(
        pendingFlag,
        JSON.stringify({ from: legacy.dir, error: error?.message })
      );
    } catch {}
    return { migrated: false, reason: "copy_failed", error: error?.message };
  }
}

module.exports = { migrateLegacyUserData, MARKER, SKIP_NAMES, PENDING_SUFFIX };
