#!/bin/bash
# ═══════════════════════════════════════════════════════════════
# 6GEO Mac Mini Setup Script
# Run this on the Mac Mini to get everything ready
# ═══════════════════════════════════════════════════════════════

set -e
echo ""
echo "🖥️  6GEO Mac Mini Setup"
echo "═══════════════════════════════════════"
echo ""

# ─── 1. Check for Node.js ────────────────────────────────────
if ! command -v node &> /dev/null; then
  echo "📦 Node.js not found. Installing via Homebrew..."
  if ! command -v brew &> /dev/null; then
    echo "🍺 Installing Homebrew first..."
    /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
    # Add brew to path for Apple Silicon Macs
    if [ -f "/opt/homebrew/bin/brew" ]; then
      eval "$(/opt/homebrew/bin/brew shellenv)"
      echo 'eval "$(/opt/homebrew/bin/brew shellenv)"' >> ~/.zprofile
    fi
  fi
  brew install node
  echo "✅ Node.js $(node -v) installed"
else
  echo "✅ Node.js $(node -v) found"
fi

# ─── 2. Check for Git ────────────────────────────────────────
if ! command -v git &> /dev/null; then
  echo "📦 Installing Git..."
  brew install git
fi
echo "✅ Git $(git --version | cut -d' ' -f3) found"

# ─── 3. Clone the app repo ──────────────────────────────────
WORK_DIR="$HOME/6geo"
mkdir -p "$WORK_DIR"
cd "$WORK_DIR"

if [ ! -d "6geo-app" ]; then
  echo ""
  echo "📥 Cloning 6GEO app..."
  git clone https://github.com/asrosenzweig-jpg/6geo-app.git
else
  echo "📥 Updating 6GEO app..."
  cd 6geo-app && git pull origin main && cd ..
fi

# ─── 4. Install app dependencies ─────────────────────────────
echo ""
echo "📦 Installing app dependencies..."
cd 6geo-app
npm install
cd ..

# ─── 5. Install EAS CLI for builds ───────────────────────────
if ! command -v eas &> /dev/null; then
  echo ""
  echo "📦 Installing EAS CLI (for iOS/Android builds)..."
  npm install -g eas-cli
fi
echo "✅ EAS CLI $(eas --version 2>/dev/null || echo 'installed')"

# ─── 6. Set up the backend server ────────────────────────────
echo ""
echo "🔧 Setting up 6GEO backend server..."
if [ ! -d "6geo-server" ]; then
  # Copy server files from app repo or create fresh
  if [ -d "../6geo-server" ]; then
    cp -r ../6geo-server .
  fi
fi

# If the server dir exists (copied from the 6geo folder), install deps
if [ -d "6geo-server" ]; then
  cd 6geo-server
  npm install

  # Create .env from example if not exists
  if [ ! -f ".env" ] && [ -f ".env.example" ]; then
    cp .env.example .env
    echo ""
    echo "⚠️  IMPORTANT: Edit ~/6geo/6geo-server/.env and add your Anthropic API key"
    echo "   Get one at: https://console.anthropic.com/settings/keys"
  fi
  cd ..
fi

# ─── 7. Find this Mac's local IP ─────────────────────────────
LOCAL_IP=$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || echo "unknown")

echo ""
echo "═══════════════════════════════════════"
echo "✅ Setup complete!"
echo "═══════════════════════════════════════"
echo ""
echo "📁 Project location: $WORK_DIR"
echo "🌐 This Mac's IP:    $LOCAL_IP"
echo ""
echo "NEXT STEPS:"
echo ""
echo "  1. Add your Anthropic API key:"
echo "     nano ~/6geo/6geo-server/.env"
echo ""
echo "  2. Start the backend server:"
echo "     cd ~/6geo/6geo-server && npm start"
echo ""
echo "  3. Update the app to point to this Mac:"
echo "     In 6geo-app/App.js, change SIXGEO_SERVER_URL to:"
echo "     http://$LOCAL_IP:3001"
echo ""
echo "  4. Run the app in development:"
echo "     cd ~/6geo/6geo-app && npx expo start"
echo ""
echo "  5. Build for App Store:"
echo "     cd ~/6geo/6geo-app && eas build --platform ios --profile production"
echo ""
echo "  6. (Optional) Auto-start server on boot:"
echo "     See setup-autostart.sh"
echo ""
