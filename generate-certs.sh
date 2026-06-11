#!/usr/bin/env bash
# generate-certs.sh
# Generates a self-signed TLS cert valid for localhost + your machine's LAN IP.
# Run this once before `docker-compose up`. Re-run if your IP changes.
#
# The cert is NOT trusted by default — on a Meta Quest / other headset you have
# two options:
#   1. Open https://<your-ip> in the headset browser and tap "Proceed anyway"
#      (some browsers/headsets block this for WebXR even after accepting)
#   2. Sideload cert.pem as a trusted CA via the headset's settings
#      (Quest: Settings → About → Install certificates)

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CERTS_DIR="$SCRIPT_DIR/certs"
mkdir -p "$CERTS_DIR"

# -- Detect LAN IP ------------------------------------------------------------
if command -v ip &>/dev/null; then
    LOCAL_IP=$(ip route get 1.1.1.1 2>/dev/null | awk '{print $7; exit}')
elif command -v ipconfig &>/dev/null; then
    # macOS
    LOCAL_IP=$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || echo "")
fi

if [[ -z "${LOCAL_IP:-}" ]]; then
    echo "Could not auto-detect local IP. Enter it manually:"
    read -r LOCAL_IP
fi

echo "Generating cert for: localhost, 127.0.0.1, $LOCAL_IP"

openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
    -keyout "$CERTS_DIR/key.pem" \
    -out    "$CERTS_DIR/cert.pem" \
    -subj   "/CN=MolecularVR" \
    -addext "subjectAltName=DNS:localhost,IP:127.0.0.1,IP:${LOCAL_IP}"

echo
echo "✓ Certs written to $CERTS_DIR/"
echo
echo "Next steps:"
echo "  docker-compose up --build"
echo "  Then open https://$LOCAL_IP on your headset"
echo
echo "To trust the cert on a Meta Quest:"
echo "  adb push $CERTS_DIR/cert.pem /sdcard/cert.pem"
echo "  Then: Settings → About → Install certificates → CA certificate"
