// electron-builder afterPack hook (macOS only): signs the whole app.
//
// macOS ties the permissions a person gives an app (microphone, local network) to its signature.
//   - On the build Mac that has the "OnQue Mac Build" identity (SlideQueue's mac_dev.sh setup puts it in
//     ~/onque-build/keys), the app is signed with it. The identity is the same for every build, so the
//     permissions stay after an update.
//   - On any other Mac the app gets a complete ad-hoc signature. It runs the same, but an ad-hoc signature
//     changes with every build, so macOS asks for the permissions again after each update.
// Either way macOS sees one sealed app from an "unidentified developer", which a person allows once in
// System Settings; without this step a downloaded copy is reported as "damaged".
// package.json sets "identity": null, so electron-builder does not sign again after this step.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const IDENTITY = "OnQue Mac Build";

// What to sign with on this Mac. `exists` and `home` are parameters so the test needs no Mac.
function signingPlan({ home = os.homedir(), exists = fs.existsSync } = {}) {
  const keys = path.join(home, "onque-build", "keys");
  const keychain = path.join(keys, "onque-build.keychain-db");
  const passFile = path.join(keys, "keychain-pass");
  return exists(keychain) && exists(passFile) ? { identity: IDENTITY, keychain, passFile } : { identity: "-" };
}

function codesignArgs(plan, app) {
  return ["--force", "--deep", "--sign", plan.identity, ...(plan.keychain ? ["--keychain", plan.keychain] : []), app];
}

exports.default = async function macSign(context) {
  if (context.electronPlatformName !== "darwin") return;
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  const plan = signingPlan();
  if (plan.keychain) {
    // the keychain's password stays on the Mac and is never printed
    const password = fs.readFileSync(plan.passFile, "utf8").trim();
    execFileSync("security", ["unlock-keychain", "-p", password, plan.keychain], { stdio: "ignore" });
    console.log(`  • signing with "${IDENTITY}": macOS keeps the app's permissions across updates`);
  } else {
    console.log("  • no OnQue identity on this Mac: ad-hoc signature (macOS will ask for permissions again after an update)");
  }
  execFileSync("codesign", codesignArgs(plan, app), { stdio: "inherit" });
  execFileSync("codesign", ["--verify", "--deep", "--strict", app], { stdio: "inherit" });
};
exports.signingPlan = signingPlan;
exports.codesignArgs = codesignArgs;
