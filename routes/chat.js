// Chat route: streams Ollama's native /api/chat NDJSON back to the browser.
//
// The chat tab (public/app/chat.js) POSTs { model, messages, system, stream,
// enableTools, activeDocumentPath } to /api/chat and reads the response as
// newline-delimited JSON, appending chunk.message.content, rendering
// chunk.tool chips and surfacing chunk.error. Ollama already answers in that
// shape, so this route resolves the model, prepends the system prompt, and
// forwards the stream chunk by chunk. When web search is configured it also
// runs the tool-call loop so `web_search` requests are executed and fed back.
import express from 'express';
import { config } from '../config/env.js';
import { createWebSearch, WEB_SEARCH_TOOL } from '../web-search.js';

const OLLAMA_URL = String(config.OLLAMA_URL || 'http://localhost:11434').replace(/\/+$/, '');
const CHAT_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_TOOL_ROUNDS = 6;

function sendChunk(res, obj) {
  res.write(JSON.stringify(obj) + '\n');
}

async function resolveModel(requested) {
  const want = String(requested || '').trim();
  if (want) return want;
  try {
    const r = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(5000) });
    const data = await r.json().catch(() => ({}));
    return (data.models || [])[0]?.name || '';
  } catch {
    return '';
  }
}

function parseArgs(raw) {
  if (typeof raw === 'string') {
    try { return JSON.parse(raw); } catch { return {}; }
  }
  return raw && typeof raw === 'object' ? raw : {};
}

export function createChatRoutes() {
  const router = express.Router();
  const webSearch = createWebSearch({ apiKey: config.EXA_API_KEY });

  router.post('/chat', async (req, res) => {
    const body = req.body || {};
    const incoming = Array.isArray(body.messages) ? body.messages : null;
    if (!incoming || incoming.length === 0) {
      return res.status(400).json({ error: 'messages required' });
    }

    const model = await resolveModel(body.model);
    if (!model) {
      return res.status(503).json({ error: 'no Ollama model available; pull one with `ollama pull qwen2.5-coder:1.5b`' });
    }

    const convo = [];
    if (body.system) convo.push({ role: 'system', content: String(body.system) });
    for (const m of incoming) {
      if (!m || !m.role) continue;
      convo.push({ role: m.role, content: String(m.content ?? '') });
    }

    const useTools = body.enableTools !== false && webSearch.configured;
    const tools = useTools ? [WEB_SEARCH_TOOL] : undefined;

    res.status(200);
    res.setHeader('Content-Type', 'application/x-ndjson');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CHAT_TIMEOUT_MS);
    let clientGone = false;
    res.on('close', () => { if (!res.writableEnded) { clientGone = true; controller.abort(); } });

    try {
      let round = 0;
      while (round < MAX_TOOL_ROUNDS) {
        round += 1;

        const payload = { model, messages: convo, stream: true };
        if (tools) payload.tools = tools;

        const upstream = await fetch(`${OLLAMA_URL}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });

        if (!upstream.ok || !upstream.body) {
          const detail = await upstream.text().catch(() => '');
          sendChunk(res, { error: `Ollama error (${upstream.status}): ${detail.slice(0, 300)}` });
          break;
        }

        let assistantText = '';
        const toolCalls = [];
        const decoder = new TextDecoder();
        let buffer = '';

        for await (const value of upstream.body) {
          if (clientGone) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            let chunk;
            try { chunk = JSON.parse(trimmed); } catch { continue; }
            if (chunk.error) { sendChunk(res, { error: String(chunk.error) }); clientGone = true; break; }
            const content = chunk.message?.content || '';
            if (content) { assistantText += content; sendChunk(res, { message: { content } }); }
            const calls = chunk.message?.tool_calls || [];
            if (calls.length) toolCalls.push(...calls);
          }
          if (clientGone) break;
        }

        if (clientGone) break;

        if (toolCalls.length === 0) {
          if (!assistantText) sendChunk(res, { error: 'ollama returned an empty answer' });
          break;
        }

        convo.push({ role: 'assistant', content: assistantText, tool_calls: toolCalls });

        for (const call of toolCalls) {
          const name = call.function?.name || 'tool';
          const args = parseArgs(call.function?.arguments);
          let result;
          let ok = true;
          let error = null;
          let path = null;
          try {
            if (name === 'web_search') {
              result = await webSearch.search(args.query, { numResults: args.numResults });
            } else {
              ok = false;
              error = `unknown tool: ${name}`;
              result = { error };
            }
          } catch (err) {
            ok = false;
            error = err.message;
            result = { error };
          }
          sendChunk(res, { tool: { name, path, ok, error } });
          convo.push({ role: 'tool', name, content: JSON.stringify(result) });
        }
      }
    } catch (err) {
      if (!clientGone && !res.writableEnded) {
        const aborted = err?.name === 'AbortError';
        sendChunk(res, { error: aborted ? 'request timed out' : err.message });
      }
    } finally {
      clearTimeout(timer);
      if (!res.writableEnded) res.end();
    }
  });

  return router;
}

export default { createChatRoutes };