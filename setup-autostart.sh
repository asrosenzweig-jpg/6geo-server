#!/bin/bash
# Sets up 6GEO server to auto-start when the Mac Mini boots
# Run this AFTER setup-mini.sh

set -e

# Get the current username and node path
USERNAME=$(whoami)
NODE_PATH=$(which node)
SERVER_DIR="$HOME/6geo/6geo-server"

# Check server exists
if [ ! -f "$SERVER_DIR/server.js" ]; then
  echo "❌ Server not found at $SERVER_DIR"
  echo "   Run setup-mini.sh first"
  exit 1
fi

# Create the launch agent plist
PLIST_PATH="$HOME/Library/LaunchAgents/com.sixgeo.server.plist"

cat > "$PLIST_PATH" << EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>com.sixgeo.server</string>
    <key>ProgramArguments</key>
    <array>
        <string>$NODE_PATH</string>
        <string>$SERVER_DIR/server.js</string>
    </array>
    <key>WorkingDirectory</key>
    <string>$SERVER_DIR</string>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>StandardOutPath</key>
    <string>/tmp/6geo-server.log</string>
    <key>StandardErrorPath</key>
    <string>/tmp/6geo-server.err</string>
    <key>EnvironmentVariables</key>
    <dict>
        <key>PATH</key>
        <string>/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin</string>
    </dict>
</dict>
</plist>
EOF

# Load it
launchctl load "$PLIST_PATH"

echo ""
echo "✅ 6GEO server will now auto-start on boot"
echo ""
echo "   Logs:    tail -f /tmp/6geo-server.log"
echo "   Errors:  tail -f /tmp/6geo-server.err"
echo ""
echo "   Stop:    launchctl unload $PLIST_PATH"
echo "   Restart: launchctl unload $PLIST_PATH && launchctl load $PLIST_PATH"
echo ""
