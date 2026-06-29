#!/bin/sh
cat > /app/dist/config.js << EOF
window.__MolecularVR = {
  SERVER_URL: "${SERVER_URL:-http://localhost:3001}"
}
EOF
exec serve -s /app/dist -l 5000