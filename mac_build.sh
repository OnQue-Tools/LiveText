#!/usr/bin/env bash
# mac_build.sh — builds LiveText for Mac on the build Mac, run from Git Bash on the PC.
#
# The Mac is the one SlideQueue builds on. Its ssh name "onque-mac" and the signing identity
# "OnQue Mac Build" come from SlideQueue's  ./mac_dev.sh new-mac  and  ./mac_dev.sh setup , so a replaced
# Mac is set up there first. Nothing a build needs lives only on the Mac.
#
#   ./mac_build.sh status   what that Mac has and what it lacks
#   ./mac_build.sh setup    Node into ~/onque-build/tools/node (no admin rights, nothing system-wide);
#                           safe to repeat
#   ./mac_build.sh sync     copy this working tree (committed or not) to ~/onque-build/livetext
#   ./mac_build.sh test     sync, install the packages, run the tests on the Mac
#   ./mac_build.sh build    sync, install, build and sign on the Mac, check the app, fetch the .dmg into
#                           release/mac/
#
# Nothing here opens a window on the Mac. Trying the built app, and answering macOS's permission
# question (Microphone), is for a person at the Mac.
set -euo pipefail

HOST=${ONQUE_MAC_HOST:-onque-mac}
REMOTE=onque-build/livetext                       # under the Mac's home folder
NODE_VERSION=v26.7.0                  # the Node the tests run with on the PC
HERE=$(cd "$(dirname "$0")" && pwd)
ON_MAC='export PATH="$HOME/onque-build/tools/node/bin:$PATH"'
# packages are installed again only when package-lock.json changed
INSTALL='LOCK=$(shasum package-lock.json | cut -d" " -f1); if [ "$(cat node_modules/.onque-lock 2>/dev/null)" != "$LOCK" ]; then npm ci && echo "$LOCK" > node_modules/.onque-lock; fi'

status() {
  ssh "$HOST" "NODE_VERSION=$NODE_VERSION bash -s" <<'EOF'
B=~/onque-build
say() { printf '  %-18s %s\n' "$1" "$2"; }
say "Mac" "$(uname -m), macOS $(sw_vers -productVersion)"
if [ -x $B/tools/node/bin/node ]; then
  HAVE=$($B/tools/node/bin/node --version)
  [ "$HAVE" = "$NODE_VERSION" ] && say "Node" "$HAVE" || say "Node" "$HAVE, not $NODE_VERSION: ./mac_build.sh setup"
else
  say "Node" "MISSING: ./mac_build.sh setup"
fi
if security find-certificate -c "OnQue Mac Build" $B/keys/onque-build.keychain-db >/dev/null 2>&1 && [ -f $B/keys/keychain-pass ]; then
  say "signing identity" "OnQue Mac Build (permissions stay after an update)"
else
  say "signing identity" "MISSING: the build would be ad-hoc signed. SlideQueue's ./mac_dev.sh setup puts it there"
fi
EOF
}

setup() {
  ssh "$HOST" "NODE_VERSION=$NODE_VERSION bash -s" <<'EOF'
set -euo pipefail
if [ "$(uname -m)" != arm64 ]; then
  echo "this Mac is not Apple Silicon: the Mac build is for arm64" >&2
  exit 1
fi
T=~/onque-build/tools
if [ -x "$T/node/bin/node" ] && [ "$("$T/node/bin/node" --version)" = "$NODE_VERSION" ]; then
  echo "Node $NODE_VERSION is already in $T/node"
  exit 0
fi
mkdir -p "$T"
W=$(mktemp -d)
trap 'rm -rf "$W"' EXIT
F=node-$NODE_VERSION-darwin-arm64.tar.gz
curl -fsSL -o "$W/$F" "https://nodejs.org/dist/$NODE_VERSION/$F"
curl -fsSL -o "$W/SHASUMS256.txt" "https://nodejs.org/dist/$NODE_VERSION/SHASUMS256.txt"
(cd "$W" && grep " $F\$" SHASUMS256.txt | shasum -a 256 -c -)     # the download is the one nodejs.org lists
rm -rf "$T/node.new"
mkdir "$T/node.new"
tar -xzf "$W/$F" -C "$T/node.new" --strip-components 1
rm -rf "$T/node"
mv "$T/node.new" "$T/node"
echo "Node $("$T/node/bin/node" --version) is in $T/node"
EOF
  status
}

sync() {
  # a fresh copy each time, except what is slow to make again: the installed packages and the build output,
  # and the model the tests download
  ssh "$HOST" "mkdir -p ~/$REMOTE && find ~/$REMOTE -mindepth 1 -maxdepth 1 ! -name node_modules ! -name release ! -name models -exec rm -rf {} +"
  (cd "$HERE" && git ls-files -co --exclude-standard -z | tar --null -cf - -T -) \
    | ssh "$HOST" "tar -xf - -C ~/$REMOTE"
}

run_tests() {
  sync
  ssh "$HOST" "$ON_MAC && cd ~/$REMOTE && $INSTALL && npm run fetch-model && npm test"
}

build() {
  local dmg
  dmg=livetext-mac-arm64.dmg
  sync
  ssh "$HOST" "$ON_MAC && cd ~/$REMOTE && $INSTALL && rm -rf release && npm run dist:mac"
  # what was built: who signed it, what macOS will tell the person, and nothing of Windows inside
  ssh "$HOST" "bash -s" <<'EOF'
set -euo pipefail
APP=$(ls -d ~/onque-build/livetext/release/mac-arm64/*.app)
echo "built: $(basename "$APP")  $(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$APP/Contents/Info.plist")"
codesign --verify --deep --strict "$APP" && echo "signature: whole and valid"
codesign -dv "$APP" 2>&1 | grep -E "^(Identifier|Authority|Signature|TeamIdentifier)" | sed 's/^/  /'
codesign -d -r- "$APP" 2>&1 | grep "designated" | cut -c1-160 | sed 's/^/  /'
echo "macOS asks: $(/usr/libexec/PlistBuddy -c 'Print :NSMicrophoneUsageDescription' "$APP/Contents/Info.plist")"
if find "$APP" -iname "*.dll" -o -iname "*.exe" | grep -q .; then
  echo "Windows files inside the Mac app:"; find "$APP" -iname "*.dll" -o -iname "*.exe" | sed 's/^/  /' | head
else
  echo "no Windows files inside the Mac app"
fi
EOF
  mkdir -p "$HERE/release/mac"
  ssh "$HOST" "cat ~/$REMOTE/release/$dmg" > "$HERE/release/mac/$dmg"
  echo "fetched release/mac/$dmg ($(($(wc -c < "$HERE/release/mac/$dmg") / 1048576)) MB)"
}

case "${1:-}" in
  status) status ;;
  setup)  setup ;;
  sync)   sync ;;
  test)   run_tests ;;
  build)  build ;;
  *)      sed -n '2,/^set /p' "$0" | grep '^#' | sed 's/^# \{0,1\}//'; exit 2 ;;
esac
