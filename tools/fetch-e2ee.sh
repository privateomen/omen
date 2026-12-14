#!/bin/sh
# The chat encrypts with OffRouter's module, which is not part of this repository.
# This fetches the copy OffRouter serves and checks it against the hash below, so
# a changed file stops the build instead of going into it unread.
set -e
URL=https://offrouter.org/assets/e2ee/e2ee.js
SHA256=00ea0baaef61872723eddb27ed8857f0b5f0b3aa585e27ccaa390a4e77938421
mkdir -p web/vendor
curl -fsS "$URL" -o web/vendor/e2ee.tmp
GOT=$(openssl dgst -sha256 -r web/vendor/e2ee.tmp | cut -d' ' -f1)
if [ "$GOT" != "$SHA256" ]; then
  rm web/vendor/e2ee.tmp
  echo "OffRouter's e2ee.js has changed ($GOT). Read the new file, then update SHA256 here." >&2
  exit 1
fi
mv web/vendor/e2ee.tmp web/vendor/e2ee.js
