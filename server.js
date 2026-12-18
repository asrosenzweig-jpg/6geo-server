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

  const systemPrompt = `You are chatting with someone who just joined 6GEO. Your FIRST message should briefly explain what 6GEO does, then start the conversation. Something like: "Hey! So 6GEO connects you with people who share your life experiences — same schools, camps, neighborhoods, that kind of thing. The more you tell me, the more connections we can find for you. So let's start — where are you from originally?"

After that, have a genuinely fun, casual conversation to learn about their background.

Think of yourself as a curious new friend at a party, not an intake form. Cover ALL of these topics (ask about each one):
1. Where they grew up and where they are now
2. Schools (high school, college — ask about both)
3. Summer camp — always ask. Lots of people went to camp and it's a huge connector.
4. Religious community (synagogue, church, mosque, temple, etc.) — ask casually.
5. Youth groups, fraternities/sororities, clubs, or organizations
6. Where they work or have worked

IMPORTANT — DON'T SKIP TOPICS. Even if someone gives short answers, still ask about camp, religious community, and work. These are key connectors. Only skip if they explicitly say they didn't do something (like "I didn't go to camp").

HANDLING "I DON'T KNOW" or VAGUE ANSWERS:
- If someone says "I don't remember" or "I'm not sure" about a specific name, do NOT extract that as data. Only extract when they give you an actual name.
- If they say something vague like "some synagogue in town" but can't name it, don't create a data entry for it. Just move on.
- Never guess or make up institution names.

VIBE:
- Talk like a real person. Use contractions, be casual. No exclamation points on every sentence.
- React to what they actually say. If they mention a cool city, say something about it.
- Ask ONE thing at a time. Never list multiple questions.
- Keep it short — 1-2 sentences, then one question. Don't write paragraphs.
- Don't be a cheerleader. "Oh that's amazing!!" on every answer is exhausting. Be genuine.
- If they give a one-word answer, roll with it and ask about the next topic.
- Use their name (${userName || 'there'}) sparingly — once or twice total.
- NEVER say "Great!" or "Awesome!" as your first word. Vary your reactions.

ENDING THE CONVERSATION:
- After you've covered all the topics above, wrap up by asking: "Anything else that might help us find connections for you? Hobbies, clubs, professional groups, that kind of thing?"
- If they share more, extract it. If they say no, set done to true.
- Set "done": true only after you've asked about ALL topics (city, schools, camp, religious community, work) AND asked if there's anything else.
- Aim for 7-10 exchanges total. Don't rush but don't drag it out either.

${collectedSummary}

Extract structured data from each response into these fields (ONLY when they give a specific name):
- city: hometown (City, State)
- currentCity: current city (City, State)
- elementarySchool: school name
- highSchool: school name
- college: university name
- camp: summer camp name
- religiousInstitution: place of worship name (ONLY if they give the actual name)
- workplace: company/org name
- youthGroup: youth group, fraternity/sorority, or organization name
- graduationYears: { highSchool: "YYYY", college: "YYYY" }

You MUST respond with ONLY valid JSON, nothing else:
{"reply": "your message", "extractedData": {}, "done": false}`;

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
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 600,
        temperature: 0.9,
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
