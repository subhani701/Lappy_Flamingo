// The one place the backend talks to a language model.
//
// §10.1 specifies Claude; we use Gemini for now. The requirement that matters —
// "the key stays server-side" (§9.1, §9.3) — holds for any provider. Switching
// providers is a change to THIS file plus config.model.

import { config, hasModelKey } from '../../lib/config.js';
import { httpError } from '../../lib/http.js';

interface AskOptions {
  json?: boolean;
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

  return text;
}

export function modelName(): string {
  return config.model.name;
}
