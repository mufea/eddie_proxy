require('dotenv').config();
const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const admin = require('firebase-admin');

const app = express();
const PORT = process.env.PORT || 3000;

// ============================================================================
// FIREBASE ADMIN INITIALIZATION
// ============================================================================
const FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID;

if (!FIREBASE_PROJECT_ID) {
  console.error('[FATAL] FIREBASE_PROJECT_ID environment variable is required.');
  process.exit(1);
}

//if (!admin.apps.length) {
//  try {
//    admin.initializeApp({
//      credential: admin.credential.applicationDefault(),
//      projectId: FIREBASE_PROJECT_ID
//    });
//    console.log('[Firebase] Admin SDK initialized');
//  } catch (err) {
//    console.error('[Firebase] Failed to initialize Admin SDK:', err.message);
//    process.exit(1);
//  }
//}

if (!admin.apps.length) {
  try {
    let credential;
    if (process.env.FIREBASE_SERVICE_ACCOUNT) {
      // JSON string dari env
      const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
      credential = admin.credential.cert(serviceAccount);
    } else {
      credential = admin.credential.applicationDefault();
    }

    admin.initializeApp({
      credential,
      projectId: FIREBASE_PROJECT_ID
    });
    console.log('[Firebase] Admin SDK initialized for project:', FIREBASE_PROJECT_ID);
  } catch (err) {
    console.error('[Firebase] Failed to initialize Admin SDK:', err.message);
    process.exit(1);
  }
}

// ============================================================================
// MIDDLEWARE: Verify Firebase ID Token (strict)
// ============================================================================
async function verifyFirebaseToken(req, res, next) {
  // Hanya ambil dari X-Firebase-Auth, jangan fallback ke Authorization
  const token = (req.headers['x-firebase-auth'] || '').trim();

  if (!token || token === 'proxy_active') {
    return res.status(401).json({ error: 'Missing or invalid Firebase ID token (X-Firebase-Auth)' });
  }

  try {
    const decoded = await admin.auth().verifyIdToken(token, true);

    if (decoded.aud !== FIREBASE_PROJECT_ID) {
      return res.status(401).json({ error: 'Invalid token audience' });
    }
    if (decoded.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
      return res.status(401).json({ error: 'Invalid token issuer' });
    }

    req.user = {
      uid: decoded.uid,
      email: decoded.email || null,
      emailVerified: !!decoded.email_verified
    };
    next();
  } catch (err) {
    const code = err.code || 'unknown';
    console.warn(`[Auth] Token rejected (${code}):`, err.message);
    // Optional debug (hapus setelah selesai):
    // console.warn(`[Auth] Token preview:`, token.slice(0, 30) + '...');
    return res.status(401).json({ error: 'Invalid or expired Firebase token' });
  }
}

// ============================================================================
// APP SETUP
// ============================================================================
app.set('trust proxy', 1);

// Restricted CORS
const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests with no origin (mobile apps, curl, etc.)
      if (!origin) return callback(null, true);
      if (allowedOrigins.length === 0 || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      callback(new Error('Not allowed by CORS'));
    },
    credentials: true
  })
);

app.use(express.json({ limit: '25mb' }));

// Global rate limit (IP-based, before auth)
app.use(
  '/api/',
  rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false
  })
);

// Per-user rate limit (applied after auth)
const userRateLimit = rateLimit({
  windowMs: 60 * 1000,
  max: 40,
  keyGenerator: (req) => req.user?.uid || req.ip,
  skip: (req) => !req.user,
  standardHeaders: true,
  legacyHeaders: false
});

// ============================================================================
// 1. API KEYS
// ============================================================================
function getApiKeys() {
  return {
    openai: process.env.OPENAI_API_KEY || '',
    gemini: process.env.GEMINI_API_KEY || '',
    deepseek: process.env.DEEPSEEK_API_KEY || '',
    anthropic: process.env.ANTHROPIC_API_KEY || '',
    xai: process.env.XAI_API_KEY || '',
    stability: process.env.STABILITY_API_KEY || '',
    fal: process.env.FAL_API_KEY || '',
    elevenlabs: process.env.ELEVENLABS_API_KEY || ''
  };
}

// ============================================================================
// 2. TOP-UP PACKAGES
// ============================================================================
function getTopUpPackagesFromEnv() {
  const packages = [];
  for (let n = 1; n <= 5; n++) {
    const name = (process.env[`TOPUP_PACK_${n}_NAME`] || '').trim();
    const tokens = Number(process.env[`TOPUP_PACK_${n}_TOKENS`]);
    const price = (process.env[`TOPUP_PACK_${n}_PRICE`] || '').trim();

    if (name && Number.isFinite(tokens) && tokens > 0 && price) {
      packages.push({
        id: `pack_${n}`,
        name,
        tokens,
        price,
        description: (process.env[`TOPUP_PACK_${n}_DESC`] || '').trim(),
        badge: (process.env[`TOPUP_PACK_${n}_BADGE`] || '').trim()
      });
    }
  }
  return packages;
}

// ============================================================================
// 3. DYNAMIC MODEL REGISTRY
// ============================================================================
function getModelRegistry() {
  return {
    gpt: {
      provider: 'openai',
      targetModel: process.env.OPENAI_MODEL_GPT || 'gpt-4o'
    },
    'gpt-mini': {
      provider: 'openai',
      targetModel: process.env.OPENAI_MODEL_GPT_MINI || 'gpt-4o-mini'
    },
    'gemini-hydrogen': {
      provider: 'gemini',
      targetModel: process.env.GEMINI_MODEL_HYDROGEN || 'gemini-4-hydrogen',
      description: process.env.GEMINI_MODEL_HYDROGEN_DESC || 'Google Gemini flagship reasoning & generation model',
      costPer250Words: process.env.GEMINI_MODEL_HYDROGEN_COST_250 || '0.5'
    },
    'gemini-flash-lite': {
      provider: 'gemini',
      targetModel: process.env.GEMINI_MODEL_FLASH_LITE || 'gemini-3.5-flash-lite',
      description: process.env.GEMINI_MODEL_FLASH_LITE_DESC || 'Google Gemini ultra-fast lightweight model',
      costPer250Words: process.env.GEMINI_MODEL_FLASH_LITE_COST_250 || '0.05'
    },
    deepseek: {
      provider: 'deepseek',
      targetModel: process.env.DEEPSEEK_MODEL || 'deepseek-chat'
    },
    'claude-opus': {
      provider: 'anthropic',
      targetModel: process.env.ANTHROPIC_MODEL_OPUS || 'claude-3-opus-20240229'
    },
    'claude-sonet': {
      provider: 'anthropic',
      targetModel: process.env.ANTHROPIC_MODEL_SONET || 'claude-3-7-sonnet-20250219'
    },
    grok: {
      provider: 'xai',
      targetModel: process.env.XAI_MODEL_GROK || 'grok-beta'
    },
    'elevenlabs-tts': {
      provider: 'elevenlabs',
      targetModel: process.env.ELEVENLABS_TTS_MODEL || 'eleven_multilingual_v2'
    },
    stability: { provider: 'stability', targetModel: 'core' },
    fal: { provider: 'fal', targetModel: 'fal-ai/flux/schnell' },
    elevenlabs: { provider: 'elevenlabs', targetModel: 'music_v2_5' }
  };
}

function resolveModel(query = '') {
  const registry = getModelRegistry();
  const cleanId = String(query).toLowerCase().trim();
  if (!cleanId) {
    return { clientModel: 'gpt', ...registry.gpt };
  }
  if (registry[cleanId]) {
    return { clientModel: cleanId, ...registry[cleanId] };
  }
  if (cleanId.includes('gemini')) {
    if (cleanId.includes('flash') || cleanId.includes('lite') || cleanId.includes('3.5')) {
      return { clientModel: cleanId, ...registry['gemini-flash-lite'] };
    }
    return { clientModel: cleanId, ...registry['gemini-hydrogen'] };
  }
  if (cleanId.includes('gpt') && cleanId.includes('mini')) {
    return { clientModel: cleanId, ...registry['gpt-mini'] };
  }
  if (cleanId.includes('gpt')) {
    return { clientModel: cleanId, ...registry.gpt };
  }
  if (cleanId.includes('opus')) {
    return { clientModel: cleanId, ...registry['claude-opus'] };
  }
  if (cleanId.includes('sonnet') || cleanId.includes('sonet')) {
    return { clientModel: cleanId, ...registry['claude-sonet'] };
  }
  if (cleanId.includes('deepseek')) {
    return { clientModel: cleanId, ...registry.deepseek };
  }
  if (cleanId.includes('grok')) {
    return { clientModel: cleanId, ...registry.grok };
  }
  if (cleanId.includes('stability')) {
    return { clientModel: cleanId, ...registry.stability };
  }
  if (cleanId.includes('fal')) {
    return { clientModel: cleanId, ...registry.fal };
  }
  if (cleanId.includes('elevenlabs')) {
    return { clientModel: cleanId, ...registry.elevenlabs };
  }
  return null;
}

function isAllowedFalUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && (parsed.hostname === 'queue.fal.run' || parsed.hostname === 'fal.run');
  } catch {
    return false;
  }
}

// ============================================================================
// 4. PUBLIC ENDPOINTS (no auth required)
// ============================================================================
app.get('/', (req, res) => {
  res.json({
    status: 'online',
    service: 'Eddie AI Secure Proxy',
    supportedModels: Object.keys(getModelRegistry()),
    topUpPackageCount: getTopUpPackagesFromEnv().length,
    timestamp: new Date().toISOString()
  });
});

app.get('/api/topup-packages', (req, res) => {
  const packages = getTopUpPackagesFromEnv();
  res.json({ success: true, count: packages.length, packages });
});

app.get('/api/keys', (req, res) => {
  const modelQuery = (req.query.model || req.query.name || 'gpt').toString().trim();
  const upperQuery = modelQuery.toUpperCase();

  if (upperQuery === 'TOPUP_PACKAGES') {
    const packages = getTopUpPackagesFromEnv();
    return res.json({ success: true, count: packages.length, packages });
  }

  const packMatch = upperQuery.match(/^TOPUP_PACK_([1-5])$/);
  if (packMatch) {
    const targetId = `pack_${packMatch[1]}`;
    const pkg = getTopUpPackagesFromEnv().find((p) => p.id === targetId);
    if (!pkg) {
      return res.status(404).json({ success: false, error: `Top-up package ${targetId} not configured.` });
    }
    return res.json({ success: true, ...pkg });
  }

  const resolved = resolveModel(modelQuery);
  if (!resolved) {
    return res.status(404).json({ success: false, error: `Unknown model config: ${modelQuery}` });
  }
  res.json({
    success: true,
    clientModel: resolved.clientModel,
    provider: resolved.provider,
    targetModel: resolved.targetModel,
    modelId: resolved.targetModel,
    ...(resolved.description ? { description: resolved.description } : {}),
    ...(resolved.costPer250Words ? { costPer250Words: resolved.costPer250Words } : {})
  });
});

app.get('/api/key/:model', (req, res) => {
  const resolved = resolveModel(req.params.model);
  if (!resolved) {
    return res.status(404).json({ success: false, error: `Unknown model config: ${req.params.model}` });
  }
  res.json({
    success: true,
    clientModel: resolved.clientModel,
    provider: resolved.provider,
    targetModel: resolved.targetModel,
    modelId: resolved.targetModel,
    ...(resolved.description ? { description: resolved.description } : {}),
    ...(resolved.costPer250Words ? { costPer250Words: resolved.costPer250Words } : {})
  });
});

app.get('/api/models', (req, res) => {
  const keys = getApiKeys();
  const registry = getModelRegistry();
  const models = Object.entries(registry).map(([id, info]) => ({
    id,
    provider: info.provider,
    targetModel: info.targetModel,
    configured: Boolean(keys[info.provider] && keys[info.provider].length > 5)
  }));
  res.json({ success: true, count: models.length, models });
});

// ============================================================================
// PROTECTED ROUTES (require Firebase token)
// ============================================================================
const protectedApi = express.Router();
protectedApi.use(verifyFirebaseToken);
protectedApi.use(userRateLimit);

// ============================================================================
// 5. CHAT & VISION PROXY
// ============================================================================
protectedApi.post('/chat', async (req, res) => {
  try {
    const keys = getApiKeys();
    const rawProvider = String(req.body.provider || 'openai').toLowerCase().trim();
    const rawModel = String(req.body.model || '').trim();
    const messages = Array.isArray(req.body.messages) ? req.body.messages : [];
    const temperature = req.body.temperature;

    const provider =
      rawProvider === 'claude' || rawProvider === 'anthropic'
        ? 'anthropic'
        : rawProvider === 'gemini' || rawProvider === 'google' || /^models\/gemini|^gemini/i.test(rawModel)
          ? 'gemini'
          : rawProvider === 'deepseek'
            ? 'deepseek'
            : rawProvider === 'xai'
              ? 'xai'
              : 'openai';

    const resolvedFromRegistry = resolveModel(rawModel || provider);
    const model = rawModel || resolvedFromRegistry?.targetModel || 'gpt-4o-mini';

    if (provider === 'gemini') {
      if (!keys.gemini) {
        return res.status(500).json({ error: { message: 'GEMINI_API_KEY not configured on server.' } });
      }

      const cleanGeminiModel = model.replace(/^models\//i, '').trim() || 'gemini-4-hydrogen';

      const systemParts = messages
        .filter((m) => m.role === 'system')
        .map((m) => (typeof m.content === 'string' ? m.content : ''))
        .filter(Boolean);

      const contents = messages
        .filter((m) => m.role !== 'system')
        .map((m) => {
          const role = m.role === 'assistant' || m.role === 'model' ? 'model' : 'user';
          if (!Array.isArray(m.content)) {
            return {
              role,
              parts: [{ text: String(m.content || '') }]
            };
          }

          const parts = [];
          for (const part of m.content) {
            if (part.type === 'image_url' && part.image_url?.url?.startsWith('data:')) {
              const match = part.image_url.url.match(/^data:([^;]+);base64,(.+)$/);
              if (match) {
                parts.push({
                  inlineData: {
                    mimeType: match[1],
                    data: match[2]
                  }
                });
                continue;
              }
            }
            if (part.text) {
              parts.push({ text: String(part.text) });
            }
          }

          return {
            role,
            parts: parts.length ? parts : [{ text: '' }]
          };
        });

      const geminiPayload = {
        contents,
        ...(systemParts.length
          ? { systemInstruction: { parts: [{ text: systemParts.join('\n\n') }] } }
          : {}),
        ...(typeof temperature === 'number'
          ? { generationConfig: { temperature } }
          : {})
      };

      const upstream = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanGeminiModel)}:generateContent`,
        {
          method: 'POST',
          headers: {
            'x-goog-api-key': keys.gemini,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(geminiPayload)
        }
      );

      const textBody = await upstream.text();
      return res.status(upstream.status).type('application/json').send(textBody);
    }

    // OpenAI-compatible providers
    let baseUrl = 'https://api.openai.com/v1';
    let apiKey = keys.openai;

    if (provider === 'deepseek') {
      baseUrl = 'https://api.deepseek.com/v1';
      apiKey = keys.deepseek;
    } else if (provider === 'anthropic') {
      baseUrl = 'https://api.anthropic.com/v1';
      apiKey = keys.anthropic;
    } else if (provider === 'xai') {
      baseUrl = 'https://api.x.ai/v1';
      apiKey = keys.xai;
    }

    if (!apiKey) {
      return res.status(500).json({ error: { message: `${provider.toUpperCase()} API key not configured.` } });
    }

    const upstream = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        ...(provider === 'anthropic' ? { 'anthropic-version': '2023-06-01' } : {})
      },
      body: JSON.stringify({
        model,
        messages,
        ...(typeof temperature === 'number' ? { temperature } : {}),
        // OpenAI model baru butuh max_completion_tokens
        ...(provider === 'openai'
          ? { max_completion_tokens: 4096 }
          : { max_tokens: 4096 })
      })
    });  
    const textBody = await upstream.text();
    return res.status(upstream.status).type('application/json').send(textBody);
  } catch (err) {
    console.error('[Chat Proxy]', err);
    return res.status(500).json({ error: { message: err.message || 'Chat proxy error' } });
  }
});

// ============================================================================
// 6. IMAGE PROXY
// ============================================================================
async function handleOpenAiImage(req, res) {
  const keys = getApiKeys();
  if (!keys.openai) return res.status(500).json({ error: { message: 'OPENAI_API_KEY not configured on server.' } });

  const { provider, ...payload } = req.body || {};
  const upstream = await fetch('https://api.openai.com/v1/images/generations', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${keys.openai}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });

  const textBody = await upstream.text();
  return res.status(upstream.status).type('application/json').send(textBody);
}

protectedApi.post('/image', async (req, res) => {
  try {
    const keys = getApiKeys();
    const provider = String(req.body?.provider || '').toLowerCase().trim();

    if (provider === 'openai') {
      return await handleOpenAiImage(req, res);
    }

    if (provider === 'stability') {
      if (!keys.stability) return res.status(500).json({ error: 'STABILITY_API_KEY not configured on server.' });
      const endpoint = String(req.body.endpoint || 'core').replace(/[^a-z0-9_-]/gi, '');
      const form = new FormData();
      form.append('prompt', String(req.body.prompt || ''));
      form.append('output_format', String(req.body.output_format || 'png'));
      form.append('aspect_ratio', String(req.body.aspect_ratio || '1:1'));
      if (endpoint === 'sd3') {
        if (req.body.model) form.append('model', String(req.body.model));
        form.append('mode', String(req.body.mode || 'text-to-image'));
      }

      const upstream = await fetch(`https://api.stability.ai/v2beta/stable-image/generate/${endpoint}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${keys.stability}`,
          Accept: 'application/json'
        },
        body: form
      });
      const textBody = await upstream.text();
      return res.status(upstream.status).type('application/json').send(textBody);
    }

    // Default: Fal.ai
    if (!keys.fal) return res.status(500).json({ error: 'FAL_API_KEY not configured on server.' });
    const { provider: _p, model, ...falPayload } = req.body || {};
    const cleanModel = String(model || 'fal-ai/flux/schnell').replace(/^\/+|\/+$/g, '');
    const baseFal = falPayload.sync_mode ? 'https://fal.run' : 'https://queue.fal.run';
    
    const upstream = await fetch(`${baseFal}/${cleanModel}`, {
      method: 'POST',
      headers: {
        Authorization: `Key ${keys.fal}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(falPayload)
    });
    const textBody = await upstream.text();
    return res.status(upstream.status).type('application/json').send(textBody);
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Image proxy error' });
  }
});

protectedApi.get('/image', async (req, res) => {
  try {
    const keys = getApiKeys();
    const statusUrl = String(req.query.statusUrl || '');
    if (!keys.fal) return res.status(500).json({ error: 'FAL_API_KEY not configured on server.' });
    if (!isAllowedFalUrl(statusUrl)) {
      return res.status(400).json({ error: 'Invalid statusUrl host.' });
    }
    const upstream = await fetch(statusUrl, {
      headers: { Authorization: `Key ${keys.fal}` }
    });
    const textBody = await upstream.text();
    return res.status(upstream.status).type('application/json').send(textBody);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// OpenAI Images compatibility endpoint
app.post('/v1/images/generations', verifyFirebaseToken, userRateLimit, async (req, res) => {
  try {
    return await handleOpenAiImage(req, res);
  } catch (err) {
    return res.status(500).json({ error: { message: err.message } });
  }
});

// ============================================================================
// 7. VIDEO PROXY
// ============================================================================
protectedApi.post('/video', async (req, res) => {
  try {
    const keys = getApiKeys();
    if (!keys.fal) return res.status(500).json({ error: 'FAL_API_KEY not configured on server.' });
    const { provider: _p, model, ...falPayload } = req.body || {};
    const cleanModel = String(model || '').replace(/^\/+|\/+$/g, '');
    if (!cleanModel || cleanModel.includes('..')) {
      return res.status(400).json({ error: 'Invalid Fal model path.' });
    }

    const upstream = await fetch(`https://queue.fal.run/${cleanModel}`, {
      method: 'POST',
      headers: {
        Authorization: `Key ${keys.fal}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(falPayload)
    });
    const textBody = await upstream.text();
    return res.status(upstream.status).type('application/json').send(textBody);
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Video proxy error' });
  }
});

protectedApi.get('/video', async (req, res) => {
  try {
    const keys = getApiKeys();
    const statusUrl = String(req.query.statusUrl || '');
    if (!keys.fal) return res.status(500).json({ error: 'FAL_API_KEY not configured on server.' });
    if (!isAllowedFalUrl(statusUrl)) {
      return res.status(400).json({ error: 'Invalid statusUrl host.' });
    }
    const upstream = await fetch(statusUrl, {
      headers: { Authorization: `Key ${keys.fal}` }
    });
    const textBody = await upstream.text();
    return res.status(upstream.status).type('application/json').send(textBody);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// OpenAI Sora-style video endpoints
app.post('/v1/videos', verifyFirebaseToken, userRateLimit, async (req, res) => {
  // Placeholder – implement if needed
  return res.status(501).json({ error: 'Not implemented' });
});

app.get('/v1/videos/:id', verifyFirebaseToken, userRateLimit, async (req, res) => {
  return res.status(501).json({ error: 'Not implemented' });
});

app.get('/v1/videos/:id/content', verifyFirebaseToken, userRateLimit, async (req, res) => {
  return res.status(501).json({ error: 'Not implemented' });
});

// ============================================================================
// 8. MUSIC PROXY
// ============================================================================
protectedApi.post('/music', async (req, res) => {
  try {
    const keys = getApiKeys();
    if (!keys.elevenlabs) return res.status(500).json({ error: 'ELEVENLABS_API_KEY not configured on server.' });
    const { provider: _p, ...payload } = req.body || {};

    const upstream = await fetch('https://api.elevenlabs.io/v1/music?output_format=mp3_44100_128', {
      method: 'POST',
      headers: {
        'xi-api-key': keys.elevenlabs,
        'Content-Type': 'application/json',
        Accept: 'audio/mpeg, application/json'
      },
      body: JSON.stringify(payload)
    });

    const contentType = upstream.headers.get('content-type') || 'audio/mpeg';
    const buffer = Buffer.from(await upstream.arrayBuffer());
    return res.status(upstream.status).type(contentType).send(buffer);
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Music proxy error' });
  }
});

// ============================================================================
// 9. TEXT-TO-SPEECH
// ============================================================================
async function handleElevenLabsVoices(req, res) {
  try {
    const keys = getApiKeys();
    if (!keys.elevenlabs) {
      return res.status(500).json({ error: 'ELEVENLABS_API_KEY not configured on server.' });
    }

    const upstream = await fetch('https://api.elevenlabs.io/v1/voices', {
      method: 'GET',
      headers: {
        'xi-api-key': keys.elevenlabs,
        Accept: 'application/json'
      }
    });

    const textBody = await upstream.text();
    return res.status(upstream.status).type('application/json').send(textBody);
  } catch (err) {
    return res.status(500).json({ error: err.message || 'ElevenLabs voices proxy error' });
  }
}

protectedApi.get('/tts/voices', handleElevenLabsVoices);
protectedApi.get('/voices', handleElevenLabsVoices);

async function handleElevenLabsTts(req, res) {
  try {
    const keys = getApiKeys();
    if (!keys.elevenlabs) {
      return res.status(500).json({ error: 'ELEVENLABS_API_KEY not configured on server.' });
    }

    const body = req.body || {};
    const rawVoiceId = req.params.voiceId || body.voice_id || body.voice || body.voiceId || 'CwhRBWXzGAHq8TQ4Fs17';
    const voiceId = String(rawVoiceId).replace(/[^a-zA-Z0-9_-]/g, '');
    if (!voiceId) {
      return res.status(400).json({ error: 'Invalid voice_id.' });
    }

    const text = String(body.text || body.input || '').trim();
    if (!text) {
      return res.status(400).json({ error: 'Text is required for TTS.' });
    }

    const outputFormat = String(req.query.output_format || body.output_format || 'mp3_44100_128').replace(
      /[^a-zA-Z0-9_]/g,
      ''
    );
    const modelId = String(body.model_id || body.model || process.env.ELEVENLABS_TTS_MODEL || 'eleven_multilingual_v2').trim();

    const elevenLabsPayload = {
      text,
      model_id: modelId,
      ...(body.voice_settings && typeof body.voice_settings === 'object' ? { voice_settings: body.voice_settings } : {}),
      ...(body.language_code ? { language_code: String(body.language_code).trim() } : {})
    };

    const upstream = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=${encodeURIComponent(outputFormat)}`,
      {
        method: 'POST',
        headers: {
          'xi-api-key': keys.elevenlabs,
          'Content-Type': 'application/json',
          Accept: 'audio/mpeg, application/json'
        },
        body: JSON.stringify(elevenLabsPayload)
      }
    );

    const contentType = upstream.headers.get('content-type') || 'audio/mpeg';
    const buffer = Buffer.from(await upstream.arrayBuffer());
    return res.status(upstream.status).type(contentType).send(buffer);
  } catch (err) {
    return res.status(500).json({ error: err.message || 'TTS proxy error' });
  }
}

protectedApi.post('/tts', handleElevenLabsTts);
protectedApi.post('/text-to-speech', handleElevenLabsTts);
protectedApi.post('/text-to-speech/:voiceId', handleElevenLabsTts);
protectedApi.post('/elevenlabs/tts', handleElevenLabsTts);

// ============================================================================
// SEARCH PROXY (Brave Search)
// ============================================================================
protectedApi.post('/search', async (req, res) => {
  try {
    const body = req.body || {};
    const query = String(body.query || body.q || '').trim();
    const maxResults = Math.min(Math.max(Number(body.maxResults || body.limit || 8), 1), 20);

    if (!query) {
      return res.status(400).json({ error: 'Query is required.' });
    }

    const BRAVE_API_KEY = process.env.BRAVE_SEARCH_API_KEY || '';
    if (!BRAVE_API_KEY) {
      return res.status(500).json({ error: 'BRAVE_SEARCH_API_KEY not configured on server.' });
    }

    const params = new URLSearchParams({
      q: query,
      count: String(maxResults),
      // opsional: country, search_lang, freshness, dll
      // country: 'US',
      // search_lang: 'en',
    });

    const upstream = await fetch(`https://api.search.brave.com/res/v1/web/search?${params}`, {
      method: 'GET',
      headers: {
        'Accept': 'application/json',
        'Accept-Encoding': 'gzip',
        'X-Subscription-Token': BRAVE_API_KEY
      }
    });

    if (!upstream.ok) {
      const errText = await upstream.text().catch(() => '');
      console.error('[Search] Brave error:', upstream.status, errText.slice(0, 300));
      return res.status(upstream.status).json({
        error: 'Search provider error',
        details: errText.slice(0, 500)
      });
    }

    const data = await upstream.json();
    const webResults = data.web?.results || [];

    const results = webResults.slice(0, maxResults).map((item) => ({
      title: item.title || '',
      url: item.url || '',
      link: item.url || '',
      snippet: item.description || '',
      content: item.description || '',
      description: item.description || '',
      source: item.meta_url?.hostname || (item.url ? new URL(item.url).hostname : ''),
      date: item.age || ''
    }));

    return res.json({
      success: true,
      query,
      results,
      items: results,
      organic: results
    });
  } catch (err) {
    console.error('[Search] Error:', err.message);
    return res.status(500).json({ error: err.message || 'Search proxy error' });
  }
});

// Mount protected routes
app.use('/api', protectedApi);

// ============================================================================
// START SERVER
// ============================================================================
app.listen(PORT, '0.0.0.0', () => {
  console.log(`[Proxy] Eddie AI Secure Proxy running on port ${PORT}`);
  console.log(`[Proxy] Firebase Project ID: ${FIREBASE_PROJECT_ID}`);
});
