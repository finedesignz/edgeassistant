const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { migrateLegacyUserData, MARKER } = require("../../src/helpers/legacyUserDataMigration");

function tmpAppData() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "tw-migrate-"));
}

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

test("copies the legacy profile on first launch and leaves the original untouched", () => {
  const appData = tmpAppData();
  const legacy = path.join(appData, "OpenWhispr");
  write(path.join(legacy, ".env"), "DICTATION_KEY=F8\n");
  write(path.join(legacy, "transcriptions.db"), "db");
  write(path.join(legacy, "Local Storage", "leveldb", "000003.log"), "ls");
  write(path.join(legacy, "secure-keys", "OPENAI_API_KEY"), "enc");
  write(path.join(legacy, "Local State"), "{}");
  write(path.join(legacy, "SingletonLock"), "lock");
  write(path.join(legacy, "Cache", "data_0"), "cache");

  const target = path.join(appData, "Titanium Whisper");
  const result = migrateLegacyUserData({
    appDataDir: appData,
    targetDir: target,
    legacyNames: ["OpenWhispr", "open-whispr"],
  });

  assert.equal(result.migrated, true);
  assert.equal(fs.readFileSync(path.join(target, ".env"), "utf8"), "DICTATION_KEY=F8\n");
  assert.ok(fs.existsSync(path.join(target, "transcriptions.db")));
  assert.ok(fs.existsSync(path.join(target, "Local Storage", "leveldb", "000003.log")));
  assert.ok(fs.existsSync(path.join(target, "secure-keys", "OPENAI_API_KEY")));
  assert.ok(fs.existsSync(path.join(target, "Local State")));
  assert.ok(!fs.existsSync(path.join(target, "SingletonLock")), "locks are not copied");
  assert.ok(!fs.existsSync(path.join(target, "Cache")), "caches are not copied");
  assert.equal(JSON.parse(fs.readFileSync(path.join(target, MARKER), "utf8")).from, legacy);
  assert.ok(fs.existsSync(path.join(legacy, "SingletonLock")), "legacy folder untouched");
  assert.ok(!fs.existsSync(`${target}.migrating`));
});

test("never runs once the new profile exists", () => {
  const appData = tmpAppData();
  write(path.join(appData, "OpenWhispr", ".env"), "A=1\n");
  write(path.join(appData, "Titanium Whisper", ".env"), "B=2\n");
  const result = migrateLegacyUserData({
    appDataDir: appData,
    targetDir: path.join(appData, "Titanium Whisper"),
    legacyNames: ["OpenWhispr"],
  });
  assert.deepEqual(result, { migrated: false, reason: "target_exists" });
  assert.equal(fs.readFileSync(path.join(appData, "Titanium Whisper", ".env"), "utf8"), "B=2\n");
});

test("does nothing for a fresh install", () => {
  const appData = tmpAppData();
  const target = path.join(appData, "Titanium Whisper");
  const result = migrateLegacyUserData({
    appDataDir: appData,
    targetDir: target,
    legacyNames: ["OpenWhispr"],
  });
  assert.deepEqual(result, { migrated: false, reason: "no_legacy" });
  assert.ok(!fs.existsSync(target));
});

test("picks the most recently used legacy folder", () => {
  const appData = tmpAppData();
  write(path.join(appData, "open-whispr", ".env"), "OLD=1\n");
  write(path.join(appData, "OpenWhispr", ".env"), "NEW=1\n");
  const old = new Date(Date.now() - 86_400_000);
  fs.utimesSync(path.join(appData, "open-whispr"), old, old);
  const target = path.join(appData, "Titanium Whisper");
  migrateLegacyUserData({
    appDataDir: appData,
    targetDir: target,
    legacyNames: ["open-whispr", "OpenWhispr"],
  });
  assert.equal(fs.readFileSync(path.join(target, ".env"), "utf8"), "NEW=1\n");
});

test("a failed copy leaves no partial profile behind", () => {
  const appData = tmpAppData();
  write(path.join(appData, "OpenWhispr", ".env"), "A=1\n");
  const target = path.join(appData, "Titanium Whisper");
  const failingFs = {
    ...fs,
    cpSync: (src, dest, opts) => {
      fs.cpSync(src, dest, opts);
      throw new Error("disk full");
    },
  };
  const result = migrateLegacyUserData({
    appDataDir: appData,
    targetDir: target,
    legacyNames: ["OpenWhispr"],
    fsImpl: failingFs,
  });
  assert.equal(result.migrated, false);
  assert.equal(result.reason, "copy_failed");
  assert.ok(!fs.existsSync(target));
  assert.ok(!fs.existsSync(`${target}.migrating`));
});

test("a failed copy is retried on the next launch, setting the fresh profile aside", () => {
  const appData = tmpAppData();
  write(path.join(appData, "OpenWhispr", ".env"), "A=1\n");
  const target = path.join(appData, "Titanium Whisper");
  const failingFs = {
    ...fs,
    cpSync: () => {
      throw new Error("file locked");
    },
  };
  const first = migrateLegacyUserData({
    appDataDir: appData,
    targetDir: target,
    legacyNames: ["OpenWhispr"],
    fsImpl: failingFs,
  });
  assert.equal(first.reason, "copy_failed");
  // The app starts anyway and creates a fresh profile.
  write(path.join(target, "logs", "app.log"), "fresh");

  const second = migrateLegacyUserData({
    appDataDir: appData,
    targetDir: target,
    legacyNames: ["OpenWhispr"],
    now: () => new Date(1_700_000_000_000),
  });
  assert.equal(second.migrated, true);
  assert.equal(fs.readFileSync(path.join(target, ".env"), "utf8"), "A=1\n");
  assert.ok(fs.existsSync(path.join(`${target}.unmigrated-1700000000000`, "logs", "app.log")));
  assert.ok(!fs.existsSync(`${target}.migration-pending`));

  const third = migrateLegacyUserData({
    appDataDir: appData,
    targetDir: target,
    legacyNames: ["OpenWhispr"],
  });
  assert.deepEqual(third, { migrated: false, reason: "target_exists" });
});

// One failed copy, then a launch that made the profile now in use.
function profileAfterFailedCopy() {
  const appData = tmpAppData();
  const legacy = path.join(appData, "OpenWhispr");
  const target = path.join(appData, "Titanium Whisper");
  write(path.join(legacy, ".env"), "A=1\n");
  write(path.join(target, ".env"), "MINE=1\n");
  write(`${target}.migration-pending`, "{}");
  const launch = (fsImpl = fs) =>
    migrateLegacyUserData({
      appDataDir: appData,
      targetDir: target,
      legacyNames: ["OpenWhispr"],
      fsImpl,
    });
  const assertKept = () => {
    assert.equal(fs.readFileSync(path.join(target, ".env"), "utf8"), "MINE=1\n");
    assert.deepEqual(
      fs.readdirSync(appData).filter((name) => /unmigrated|migrating/.test(name)),
      []
    );
  };
  return { legacy, target, launch, assertKept };
}

test("a retry that fails again keeps the profile in use", () => {
  const { launch, assertKept } = profileAfterFailedCopy();
  const result = launch({
    ...fs,
    cpSync: () => {
      throw new Error("disk full");
    },
  });
  assert.equal(result.reason, "copy_failed");
  assertKept();
});

test("a retry whose last rename fails puts the profile in use back", () => {
  const { launch, assertKept } = profileAfterFailedCopy();
  const result = launch({
    ...fs,
    renameSync: (from, to) => {
      if (from.endsWith(".migrating")) throw new Error("EPERM");
      fs.renameSync(from, to);
    },
  });
  assert.equal(result.reason, "copy_failed");
  assertKept();
});

test("a retry with no legacy folder left keeps the profile in use", () => {
  const { legacy, target, launch, assertKept } = profileAfterFailedCopy();
  fs.rmSync(legacy, { recursive: true });
  assert.equal(launch().reason, "no_legacy");
  assertKept();
  assert.ok(!fs.existsSync(`${target}.migration-pending`), "nothing left to retry");
});

test("a legacy folder that cannot be read right now stays queued for the next launch", () => {
  const { target, launch, assertKept } = profileAfterFailedCopy();
  launch({
    ...fs,
    statSync: () => {
      throw Object.assign(new Error("locked"), { code: "EACCES" });
    },
  });
  assertKept();
  assert.equal(launch().migrated, true);
  assert.equal(fs.readFileSync(path.join(target, ".env"), "utf8"), "A=1\n");
});

test("a legacy folder that cannot be read on the first launch is tried again", () => {
  const { target, launch } = profileAfterFailedCopy();
  fs.rmSync(target, { recursive: true });
  fs.rmSync(`${target}.migration-pending`);
  const first = launch({
    ...fs,
    statSync: () => {
      throw Object.assign(new Error("locked"), { code: "EACCES" });
    },
  });
  assert.equal(first.reason, "copy_failed");
  write(path.join(target, ".env"), "FRESH=1\n");
  assert.equal(launch().migrated, true);
  assert.equal(fs.readFileSync(path.join(target, ".env"), "utf8"), "A=1\n");
});

test(
  "a second launch never moves the profile of an app that is still running",
  { skip: process.platform === "win32" },
  () => {
    const { target, launch } = profileAfterFailedCopy();
    const lock = path.join(target, "SingletonLock");

    // The running app holds Chromium's lock: a sign-in link just started a second copy.
    fs.symlinkSync(`${os.hostname()}-${process.pid}`, lock);
    const before = fs.readdirSync(target).sort();
    assert.deepEqual(launch(), { migrated: false, reason: "in_use" });
    assert.deepEqual(fs.readdirSync(target).sort(), before);
    assert.ok(fs.existsSync(`${target}.migration-pending`));

    // Left behind by a crash: nothing runs, so the retry goes ahead.
    const gone = require("node:child_process").spawnSync(process.execPath, ["-e", ""]).pid;
    fs.rmSync(lock);
    fs.symlinkSync(`${os.hostname()}-${gone}`, lock);
    assert.equal(launch().migrated, true);
  }
);

const unreadableLock = (code) => ({
  ...fs,
  readlinkSync: () => {
    throw Object.assign(new Error(code), { code });
  },
});

test("a lock that cannot be read counts as in use", { skip: process.platform === "win32" }, () => {
  const { launch, assertKept } = profileAfterFailedCopy();
  assert.equal(launch(unreadableLock("EIO")).reason, "in_use");
  assertKept();
});

test("Windows leaves an open profile to the rename, not to a lock link", (t) => {
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { ...platform, value: "win32" });
  t.after(() => Object.defineProperty(process, "platform", platform));
  const { launch } = profileAfterFailedCopy();
  assert.equal(launch(unreadableLock("EINVAL")).migrated, true);
});

test(
  "an app that starts while the retry is copying keeps its profile",
  { skip: process.platform === "win32" },
  () => {
    const { target, launch, assertKept } = profileAfterFailedCopy();
    const result = launch({
      ...fs,
      cpSync: (...args) => {
        fs.cpSync(...args);
        fs.symlinkSync(`${os.hostname()}-${process.pid}`, path.join(target, "SingletonLock"));
      },
    });
    assert.equal(result.reason, "in_use");
    assertKept();
    assert.ok(fs.existsSync(`${target}.migration-pending`));
  }
);
