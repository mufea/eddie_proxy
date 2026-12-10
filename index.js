require('dotenv').config();
const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');

const app = express();
const PORT = process.env.PORT || 3000;

app.set('trust proxy', 1);
app.use(cors());
app.use(express.json({ limit: '25mb' }));

app.use(
  '/api/',
  rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false
  })
);

// ============================================================================
// 1. API KEYS (Tetap aman di server Render, tidak pernah dikirim ke HP)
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
// 2. TOP-UP PACKAGES (Murni dari Render Environment Variables: TOPUP_PACK_1..5)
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
    'gpt': {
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
    'deepseek': {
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
    'grok': {
      provider: 'xai',
      targetModel: process.env.XAI_MODEL_GROK || 'grok-beta'
    },
    'elevenlabs-tts': {
      provider: 'elevenlabs',
      targetModel: process.env.ELEVENLABS_TTS_MODEL || 'eleven_multilingual_v2'
    },
    'stability': { provider: 'stability', targetModel: 'core' },
    'fal': { provider: 'fal', targetModel: 'fal-ai/flux/schnell' },
    'elevenlabs': { provider: 'elevenlabs', targetModel: 'music_v2_5' }
  };
}

function resolveModel(query = '') {
  const registry = getModelRegistry();
  const cleanId = String(query).toLowerCase().trim();
  if (!cleanId) {
    return { clientModel: 'gpt', ...registry['gpt'] };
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
    return { clientModel: cleanId, ...registry['gpt'] };
  }
  if (cleanId.includes('opus')) {
    return { clientModel: cleanId, ...registry['claude-opus'] };
  }
  if (cleanId.includes('claude') || cleanId.includes('sonet') || cleanId.includes('sonnet')) {
    return { clientModel: cleanId, ...registry['claude-sonet'] };
  }
  if (cleanId.includes('deepseek')) {
    return { clientModel: cleanId, ...registry['deepseek'] };
  }
  if (cleanId.includes('grok')) {
    return { clientModel: cleanId, ...registry['grok'] };
  }
  if (cleanId.includes('stability')) {
    return { clientModel: cleanId, ...registry['stability'] };
  }
  if (cleanId.includes('fal')) {
    return { clientModel: cleanId, ...registry['fal'] };
  }
  if (cleanId.includes('elevenlabs')) {
    return { clientModel: cleanId, ...registry['elevenlabs'] };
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
// 4. HEALTH CHECK, MODEL REGISTRY & TOP-UP PACKAGES (TANPA API KEY)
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
// 5. CHAT & VISION PROXY (OpenAI, Google Gemini, DeepSeek, Anthropic, xAI)
// ============================================================================
app.post('/api/chat', async (req, res) => {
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

      const data = await upstream.json();
      if (!upstream.ok) return res.status(upstream.status).json(data);

      const parts = data.candidates?.[0]?.content?.parts || [];
      const visibleParts = parts.filter((p) => typeof p.text === 'string' && !p.thought);
      const fallbackParts = parts.filter((p) => typeof p.text === 'string');
      const text = (visibleParts.length ? visibleParts : fallbackParts)
        .map((p) => p.text)
        .join('\n')
        .trim();

      return res.json({
        choices: [{ message: { role: 'assistant', content: text } }]
      });
    }

    if (provider === 'anthropic') {
      if (!keys.anthropic) return res.status(500).json({ error: { message: 'ANTHROPIC_API_KEY not configured on server.' } });

      const systemParts = messages
        .filter((m) => m.role === 'system')
        .map((m) => (typeof m.content === 'string' ? m.content : ''))
        .filter(Boolean);

      const convertedMessages = messages
        .filter((m) => m.role !== 'system')
        .map((m) => {
          const role = m.role === 'assistant' ? 'assistant' : 'user';
          if (!Array.isArray(m.content)) {
            return { role, content: String(m.content || '') };
          }
          const blocks = m.content.map((part) => {
            if (part.type === 'image_url' && part.image_url?.url?.startsWith('data:')) {
              const match = part.image_url.url.match(/^data:([^;]+);base64,(.+)$/);
              if (match) {
                return {
                  type: 'image',
                  source: { type: 'base64', media_type: match[1], data: match[2] }
                };
              }
            }
            return { type: 'text', text: String(part.text || '') };
          });
          return { role, content: blocks };
        });

      const upstream = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'x-api-key': keys.anthropic,
          'anthropic-version': '2023-06-01',
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          model,
          max_tokens: 4096,
          ...(systemParts.length ? { system: systemParts.join('\n\n') } : {}),
          messages: convertedMessages
        })
      });

      const data = await upstream.json();
      if (!upstream.ok) return res.status(upstream.status).json(data);

      const text = (data.content || [])
        .filter((c) => c.type === 'text')
        .map((c) => c.text)
        .join('\n');

      return res.json({
        choices: [{ message: { role: 'assistant', content: text } }]
      });
    }

    const endpointMap = {
      openai: { url: 'https://api.openai.com/v1/chat/completions', key: keys.openai },
      deepseek: { url: 'https://api.deepseek.com/chat/completions', key: keys.deepseek },
      xai: { url: 'https://api.x.ai/v1/chat/completions', key: keys.xai }
    };

    const target = endpointMap[provider];
    if (!target.key) {
      return res.status(500).json({ error: { message: `${provider.toUpperCase()} API key not configured on server.` } });
    }

    const payload = { model, messages };
    if (temperature !== undefined && !(provider === 'openai' && /^(o[134]|gpt-5)/i.test(model))) {
      payload.temperature = temperature;
    }

    const upstream = await fetch(target.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${target.key}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });

    const textBody = await upstream.text();
    res.status(upstream.status).type('application/json').send(textBody);
  } catch (err) {
    res.status(500).json({ error: { message: err.message || 'Chat proxy error' } });
  }
});

// ============================================================================
// 6. IMAGE PROXY (OpenAI, Fal.ai, Stability AI)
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

app.post('/v1/images/generations', async (req, res) => {
  try {
    return await handleOpenAiImage(req, res);
  } catch (err) {
    return res.status(500).json({ error: { message: err.message } });
  }
});

app.post('/api/image', async (req, res) => {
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

app.get('/api/image', async (req, res) => {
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

// ============================================================================
// 7. VIDEO PROXY (Fal.ai Queue & OpenAI Sora)
// ============================================================================
app.post('/api/video', async (req, res) => {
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

app.get('/api/video', async (req, res) => {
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

app.post('/v1/videos', async (req, res) => {
  try {
    const keys = getApiKeys();
    if (!keys.openai) return res.status(500).json({ error: 'OPENAI_API_KEY not configured on server.' });
    const { provider: _p, ...payload } = req.body || {};
    const upstream = await fetch('https://api.openai.com/v1/videos', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${keys.openai}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });
    const textBody = await upstream.text();
    return res.status(upstream.status).type('application/json').send(textBody);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.get('/v1/videos/:id', async (req, res) => {
  try {
    const keys = getApiKeys();
    if (!keys.openai) return res.status(500).json({ error: 'OPENAI_API_KEY not configured on server.' });
    const upstream = await fetch(`https://api.openai.com/v1/videos/${encodeURIComponent(req.params.id)}`, {
      headers: { Authorization: `Bearer ${keys.openai}` }
    });
    const textBody = await upstream.text();
    return res.status(upstream.status).type('application/json').send(textBody);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.get('/v1/videos/:id/content', async (req, res) => {
  try {
    const keys = getApiKeys();
    if (!keys.openai) return res.status(500).json({ error: 'OPENAI_API_KEY not configured on server.' });
    const upstream = await fetch(`https://api.openai.com/v1/videos/${encodeURIComponent(req.params.id)}/content`, {
      headers: { Authorization: `Bearer ${keys.openai}` }
    });
    const contentType = upstream.headers.get('content-type') || 'video/mp4';
    const buffer = Buffer.from(await upstream.arrayBuffer());
    return res.status(upstream.status).type(contentType).send(buffer);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ============================================================================
// 8. MUSIC PROXY (ElevenLabs)
// ============================================================================
app.post('/api/music', async (req, res) => {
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
// 9. TEXT-TO-SPEECH & VOICE LIBRARY PROXY (ElevenLabs)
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

app.get('/api/tts/voices', handleElevenLabsVoices);
app.get('/api/voices', handleElevenLabsVoices);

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

    const outputFormat = String(req.query.output_format || body.output_format || 'mp3_44100_128')
      .replace(/[^a-zA-Z0-9_]/g, '');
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

app.post('/api/tts', handleElevenLabsTts);
app.post('/api/text-to-speech', handleElevenLabsTts);
app.post('/api/text-to-speech/:voiceId', handleElevenLabsTts);
app.post('/api/elevenlabs/tts', handleElevenLabsTts);

app.listen(PORT, () => {
  console.log(`[Proxy] Eddie AI Secure Proxy running on port ${PORT}`);
});
