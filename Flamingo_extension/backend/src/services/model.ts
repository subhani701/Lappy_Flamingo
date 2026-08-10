// The one place the backend talks to a language model.
//
// §10.1 specifies Claude; we use Gemini for now. The requirement that matters —
// "the key stays server-side" (§9.1, §9.3) — holds for any provider. Switching
// providers is a change to THIS file plus config.model.

import { config, hasModelKey } from '../lib/config.js';
import { httpError } from '../lib/http.js';
import { log } from '../lib/logger.js';

interface AskOptions {
  json?: boolean;
  label?: string; // a tag so the console shows which AI step this call is
}

// Print the FULL prompt sent to the model and its FULL reply, so every AI decision
// is auditable from the backend console. On unless AI_DEBUG=0.
const AI_DEBUG = process.env['AI_DEBUG'] !== '0';
function logExchange(label: string, prompt: string, reply: string): void {
  if (!AI_DEBUG) return;
  const bar = '─'.repeat(60);
  log.info(
    `\n╔═ AI ${label} ═══════════════════════════════════════════\n` +
      `║ PROMPT →\n${bar}\n${prompt}\n${bar}\n` +
      `║ RESPONSE ←\n${bar}\n${reply}\n${bar}\n╚══════════════════════════════════════════════════════════\n`,
  );
}

// Minimal shape of the Gemini response we read.
interface GeminiResponse {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
}

export async function askModel(prompt: string, options: AskOptions = {}): Promise<string> {
  if (!hasModelKey()) {
    throw httpError(500, 'GEMINI_API_KEY is not set — copy backend/.env.example to backend/.env and add your key');
  }

  const body: Record<string, unknown> = {
    contents: [{ parts: [{ text: prompt }] }],
  };
  if (options.json) {
    body['generationConfig'] = { responseMimeType: 'application/json' };
  }

  const response = await fetch(`${config.model.endpoint}/${config.model.name}:generateContent`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      // Key in a header, not the URL — URLs get logged; secrets should not.
      'x-goog-api-key': config.model.apiKey,
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const detail = await response.text();
    throw httpError(502, `Model provider returned ${response.status}: ${detail}`);
  }

  const data = (await response.json()) as GeminiResponse;
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;

  if (typeof text !== 'string') {
    throw httpError(502, 'Model reply contained no text — raw: ' + JSON.stringify(data).slice(0, 300));
  }

  logExchange(options.label ?? 'call', prompt, text);
  return text;
}

export function modelName(): string {
  return config.model.name;
}
