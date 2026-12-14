#!/usr/bin/env bash
# Tests the whole remote path against a throwaway sshd in Docker.
#   scripts/test-ssh.sh            run the tests
#   PLATFORM=linux/amd64 scripts/test-ssh.sh
set -euo pipefail
cd "$(dirname "$0")/.."
T=$(mktemp -d); NAME=gitport-test-$$
trap 'docker rm -f $NAME >/dev/null 2>&1; rm -rf "$T"' EXIT

ssh-keygen -q -t ed25519 -N '' -f "$T/key"
docker run -d --rm --name $NAME --platform "${PLATFORM:-linux/arm64}" -p 127.0.0.1::22 -e KEY="$(cat "$T/key.pub")" alpine:3 sh -c '
  apk add -q openssh git bash && ssh-keygen -A >/dev/null
  adduser -D -s /bin/bash dev && echo dev:test | chpasswd
  mkdir -p /home/dev/.ssh "/home/dev/code/app" && echo "$KEY" > /home/dev/.ssh/authorized_keys
  echo "echo noisy profile" > /home/dev/.bashrc
  cd /home/dev/code/app && git init -q -b main && git config user.name Dev && git config user.email dev@example.com
  echo one > a.txt && git add . && git commit -qm first && echo two >> a.txt && mkdir app && echo x > "app/[id].tsx"
  chown -R dev /home/dev && chmod 700 /home/dev/.ssh && chmod 600 /home/dev/.ssh/authorized_keys
  exec /usr/sbin/sshd -D -e' >/dev/null
PORT=$(docker port $NAME 22 | head -1 | sed 's/.*://')

# An ssh that uses the test key and ignores the real ~/.ssh.
mkdir "$T/bin"
cat > "$T/bin/ssh" <<S
#!/bin/sh
exec /usr/bin/ssh -F /dev/null -i "$T/key" -o IdentitiesOnly=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile="$T/known" "\$@"
S
chmod +x "$T/bin/ssh"; export PATH="$T/bin:$PATH"
for _ in $(seq 60); do ssh -o BatchMode=yes -p "$PORT" dev@127.0.0.1 true 2>/dev/null && break; sleep 1; done

export CARGO_TARGET_DIR=${CARGO_TARGET_DIR:-$HOME/Library/Caches/gitport/target}
(cd src-tauri && GITPORT_TEST_SSH="dev@127.0.0.1:$PORT" cargo test --lib -- --include-ignored --nocapture)
echo "Left on the server (want no core process):"
sleep 1
docker exec $NAME sh -c 'ps | grep "[c]ore-" || echo "no core running"; ls -la /home/dev/.cache/gitport'
