// The Mac app's signature decides whether macOS remembers the permissions a person gave (microphone, local
// network): they are tied to it. An ad-hoc signature changes with every build, so after each update macOS
// would ask again. The build Mac's "OnQue Mac Build" identity (set up by SlideQueue's mac_dev.sh) stays
// the same from build to build, so it is used whenever that Mac has it.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { signingPlan, codesignArgs } = require("../scripts/mac-sign.js");

const HOME = path.join(path.sep, "Users", "builder");
const KEYCHAIN = path.join(HOME, "onque-build", "keys", "onque-build.keychain-db");
const PASS = path.join(HOME, "onque-build", "keys", "keychain-pass");

test("a build Mac that has the OnQue identity signs with it", () => {
  const plan = signingPlan({ home: HOME, exists: (f) => f === KEYCHAIN || f === PASS });
  assert.deepEqual(plan, { identity: "OnQue Mac Build", keychain: KEYCHAIN, passFile: PASS });
  assert.deepEqual(codesignArgs(plan, "/out/App.app"),
    ["--force", "--deep", "--sign", "OnQue Mac Build", "--keychain", KEYCHAIN, "/out/App.app"]);
});

test("any other Mac still gets a whole, ad-hoc signed app", () => {
  for (const exists of [() => false, (f) => f === KEYCHAIN, (f) => f === PASS]) {
    const plan = signingPlan({ home: HOME, exists });
    assert.deepEqual(plan, { identity: "-" });
    assert.deepEqual(codesignArgs(plan, "/out/App.app"), ["--force", "--deep", "--sign", "-", "/out/App.app"]);
  }
});

test("the build runs this step and leaves the signing to it", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8"));
  assert.equal(pkg.build.afterPack, "scripts/mac-sign.js");
  assert.equal(pkg.build.mac.identity, null, "electron-builder must not look for an identity of its own");
});
