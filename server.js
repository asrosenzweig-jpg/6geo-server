// ═══════════════════════════════════════════════════════════════
// 6GEO Backend Server — Runs on Mac Mini
// Proxies Anthropic Haiku calls so the API key stays server-side
// ═══════════════════════════════════════════════════════════════

const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

// ─── Load .env file (no dotenv dependency needed) ───────────
try {
  const envPath = path.join(__dirname, '.env');
  if (fs.existsSync(envPath)) {
    fs.readFileSync(envPath, 'utf8').split('\n').forEach(line => {
      const trimmed = line.trim();
      if (trimmed && !trimmed.startsWith('#')) {
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx > 0) {
          process.env[trimmed.slice(0, eqIdx).trim()] = trimmed.slice(eqIdx + 1).trim();
        }
      }
    });
  }
} catch (e) { /* .env is optional if vars set in environment */ }

const app = express();
const PORT = process.env.PORT || 3001;
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
const ANTHROPIC_API_URL = 'https://api.anthropic.com/v1/messages';

// ─── Startup check ──────────────────────────────────────────
if (!ANTHROPIC_API_KEY || ANTHROPIC_API_KEY === 'your_key_here') {
  console.error('\n⚠️  No Anthropic API key set!');
  console.error('   Copy .env.example to .env and add your key from console.anthropic.com\n');
}

app.use(cors());
app.use(express.json());

// ─── Health check ───────────────────────────────────────────
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: '6geo-server',
    hasApiKey: !!ANTHROPIC_API_KEY && ANTHROPIC_API_KEY !== 'your_key_here',
    uptime: process.uptime(),
  });
});

// ─── Hub matching endpoint ──────────────────────────────────
// Called by the 6GEO app during onboarding when users enter
// school/camp/org names. Uses Haiku to normalize names and
// fuzzy-match against existing hubs.
app.post('/api/resolve-hub', async (req, res) => {
  const { userInput, category, categoryLabel, existingHubs } = req.body;

  if (!userInput || !category) {
    return res.status(400).json({ error: 'Missing userInput or category' });
  }

  // No key → graceful fallback (app still works, just no AI matching)
  if (!ANTHROPIC_API_KEY || ANTHROPIC_API_KEY === 'your_key_here') {
    return res.json({ normalizedName: userInput.trim(), matchedHub: null });
  }

  const label = categoryLabel || 'Hub';
  const hubList = existingHubs && existingHubs.length > 0
    ? `\nExisting ${label} hubs:\n${existingHubs.map(h => `- "${h.name}" (id: ${h.id})`).join('\n')}`
    : `\nNo existing hubs in this category yet.`;

  try {
    const response = await fetch(ANTHROPIC_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-haiku-4-5',
        max_tokens: 200,
        messages: [{
          role: 'user',
          content: `You are a hub-matching system for a social app. A user entered "${userInput}" as their ${label}.

${hubList}

Tasks:
1. Normalize the name to its official/standard form (e.g., "lincoln high" → "Lincoln High School", "Penn" → "University of Pennsylvania", "ramah berkshires" → "Camp Ramah in the Berkshires")
2. Check if any existing hub is the same place (different spelling/abbreviation/nickname for the same institution)

Respond with ONLY valid JSON, no other text:
{"normalizedName": "Official Name Here", "matchedHubId": null or "the_hub_id_if_match_found", "confidence": 0.0 to 1.0}`
        }],
      }),
    });

    if (!response.ok) {
      console.error(`Haiku API error: ${response.status} ${response.statusText}`);
      return res.json({ normalizedName: userInput.trim(), matchedHub: null });
    }

    const data = await response.json();
    const text = data?.content?.[0]?.text || '';

    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      return res.json({
        normalizedName: parsed.normalizedName || userInput.trim(),
        matchedHub: parsed.matchedHubId && parsed.confidence >= 0.8 ? parsed.matchedHubId : null,
      });
    }

    res.json({ normalizedName: userInput.trim(), matchedHub: null });
  } catch (err) {
    console.error('Haiku API error:', err.message);
    res.json({ normalizedName: userInput.trim(), matchedHub: null });
  }
});

// ─── Conversational onboarding endpoint ────────────────────
// Chat-based onboarding: Claude guides users through sharing
// their connections (city, schools, camps, workplaces, etc.)
// and extracts structured data from the conversation.
app.post('/api/onboarding-chat', async (req, res) => {
  const { messages, userName, collectedData } = req.body;

  if (!messages || !Array.isArray(messages)) {
    return res.status(400).json({ error: 'Missing messages array' });
  }

  if (!ANTHROPIC_API_KEY || ANTHROPIC_API_KEY === 'your_key_here') {
    return res.json({
      reply: "Welcome! Tell me about yourself — where did you grow up?",
      extractedData: {},
      done: false,
    });
  }

  // Build context about what we've already collected
  const collected = collectedData || {};
  const collectedSummary = Object.keys(collected).length > 0
    ? `\nData collected so far: ${JSON.stringify(collected)}`
    : '\nNo data collected yet.';

  const systemPrompt = `You are 6GEO's friendly onboarding assistant. Your job is to have a natural, warm conversation to learn about the user's real-world connections — the places and institutions that shaped their life. You need to discover:

1. **Where they grew up** (city/town)
2. **Where they live now** (if different)
3. **Schools**: elementary/middle school, high school, college/university (names and graduation years if they share them)
4. **Summer camp** (if any)
5. **Religious institution** (synagogue, church, mosque, etc. — if any)
6. **Workplace** (current or past — if they want to share)

CONVERSATION STYLE:
- Be warm, casual, and genuinely curious — like a friend getting to know them
- Ask ONE topic at a time, don't overwhelm with multiple questions
- React naturally to what they share ("Oh nice!" "Cool!" "No way, I know people from there!")
- If they give short answers, that's fine — move on naturally
- If they mention something interesting, you can briefly acknowledge it before moving to the next topic
- Don't be robotic or list-like — this should feel like a real conversation
- Use their name (${userName || 'there'}) occasionally but not every message
- Keep responses SHORT — 1-3 sentences max, then ask the next thing
- It's OK if they skip things — not everyone went to camp or wants to share their workplace

AFTER EACH USER MESSAGE, extract any structured data and include it in your response as a JSON block.
${collectedSummary}

The categories for extracted data are:
- city: hometown (city, state format)
- currentCity: where they live now (city, state format)
- elementarySchool: school name
- highSchool: school name
- college: college/university name
- camp: summer camp name
- religiousInstitution: name of synagogue/church/mosque/etc.
- workplace: company/organization name
- graduationYears: { highSchool: "YYYY", college: "YYYY" } (if mentioned)

When you've covered the main topics (at minimum: hometown and at least asked about schools), you can wrap up. Set "done": true when the conversation has covered enough ground.

RESPONSE FORMAT — you MUST respond with valid JSON only, no other text:
{
  "reply": "Your conversational message here",
  "extractedData": { "field": "value" },
  "done": false
}`;

  try {
    // Convert app messages to Claude format
    const claudeMessages = messages.map(m => ({
      role: m.role === 'user' ? 'user' : 'assistant',
      content: m.content,
    }));

    const response = await fetch(ANTHROPIC_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-haiku-4-5',
        max_tokens: 400,
        system: systemPrompt,
        messages: claudeMessages,
      }),
    });

    if (!response.ok) {
      console.error(`Haiku API error: ${response.status} ${response.statusText}`);
      return res.json({
        reply: "Tell me about where you grew up!",
        extractedData: {},
        done: false,
      });
    }

    const data = await response.json();
    const text = data?.content?.[0]?.text || '';

    // Parse JSON response
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[0]);
        return res.json({
          reply: parsed.reply || "Tell me more!",
          extractedData: parsed.extractedData || {},
          done: parsed.done || false,
        });
      } catch (parseErr) {
        // If JSON parsing fails, use the raw text as the reply
        return res.json({
          reply: text.replace(/```json/g, '').replace(/```/g, '').trim(),
          extractedData: {},
          done: false,
        });
      }
    }

    res.json({ reply: text, extractedData: {}, done: false });
  } catch (err) {
    console.error('Onboarding chat error:', err.message);
    res.json({
      reply: "Hey! Where did you grow up?",
      extractedData: {},
      done: false,
    });
  }
});

// ─── Start server ───────────────────────────────────────────
app.listen(PORT, '0.0.0.0', () => {
  console.log(`\n🌍 6GEO server running on http://localhost:${PORT}`);
  console.log(`   Hub matching:  POST http://localhost:${PORT}/api/resolve-hub`);
  console.log(`   Onboarding:   POST http://localhost:${PORT}/api/onboarding-chat`);
  console.log(`   Health check:  GET  http://localhost:${PORT}/health`);
  if (ANTHROPIC_API_KEY && ANTHROPIC_API_KEY !== 'your_key_here') {
    console.log(`   ✅ Anthropic API key loaded`);
  }
  console.log('');
});
