import { Hono } from 'hono';
import { translatePrompt } from '../../shared/translator.ts';
import type { PromptTranslationRecord } from '../../shared/types.ts';
import { translationCreateSchema } from '../../shared/validation.ts';
import { readSafeJsonBody } from '../middleware/originGuard.ts';
import { rateLimit } from '../middleware/rateLimit.ts';

interface TranslationRow {
  id: string;
  raw_input: string;
  translated_spec: string;
  tags_json: string;
  created_at: string;
}

const MAX_TRANSLATION_BYTES = 8192;
const MAX_SPEC_LEN = 6000;
const MAX_TAGS_JSON_LEN = 1024;

function parseTags(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === 'string');
    }
  } catch {
    // fallback below
  }
  return [];
}

function toRecord(row: TranslationRow): PromptTranslationRecord {
  return {
    id: row.id,
    raw_input: row.raw_input,
    translated_spec: row.translated_spec,
    tags: parseTags(row.tags_json),
    created_at: row.created_at,
  };
}

export const translationsRoute = new Hono<{ Bindings: CloudflareEnv }>();

translationsRoute.get('/', async (c) => {
  const res = await c.env.DB.prepare(
    `SELECT id, raw_input, translated_spec, tags_json, created_at
     FROM prompt_translations
     ORDER BY created_at DESC
     LIMIT 25`,
  ).all<TranslationRow>();

  return c.json({ translations: (res.results ?? []).map(toRecord) }, 200);
});

translationsRoute.post('/', rateLimit('translations:post'), async (c) => {
  const bodyResult = await readSafeJsonBody(c.req.raw, MAX_TRANSLATION_BYTES);
  if (!bodyResult.ok) {
    return c.json({ error: bodyResult.error }, bodyResult.status);
  }

  const parsed = translationCreateSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return c.json(
      {
        error: 'Invalid translation payload',
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
      400,
    );
  }

  const result = translatePrompt(parsed.data.raw_input);
  if (result.rawInput.length < 3 || result.rawInput.length > 1200) {
    return c.json({ error: 'Prompt must be between 3 and 1200 characters' }, 400);
  }

  const translatedSpec =
    result.translatedSpec.length > MAX_SPEC_LEN
      ? result.translatedSpec.slice(0, MAX_SPEC_LEN)
      : result.translatedSpec;

  const tagsJson = JSON.stringify(result.tags);
  if (tagsJson.length > MAX_TAGS_JSON_LEN) {
    return c.json({ error: 'Generated tags exceed maximum size' }, 400);
  }

  const id = crypto.randomUUID();
  const inserted = await c.env.DB.prepare(
    `INSERT INTO prompt_translations (id, raw_input, translated_spec, tags_json)
     VALUES (?1, ?2, ?3, ?4)
     RETURNING id, raw_input, translated_spec, tags_json, created_at`,
  )
    .bind(id, result.rawInput, translatedSpec, tagsJson)
    .first<TranslationRow>();

  if (!inserted) {
    throw new Error('Failed to insert prompt translation');
  }

  return c.json(
    {
      translation: toRecord(inserted),
      matchedTerms: result.matchedTerms,
      engine: result.engine,
    },
    201,
  );
});
