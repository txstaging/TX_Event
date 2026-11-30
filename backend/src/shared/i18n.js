'use strict';

/**
 * Bilingual content helpers (SRS EV-004). Localised fields are stored as JSONB `{ "en": "...", "ar": "..." }`.
 */
const { z } = require('zod');

const LOCALES = ['en', 'ar'];

/** zod schema for a localised string. At least one language must be present unless `optional`. */
const i18nString = (max = 500) =>
  z
    .object({ en: z.string().trim().max(max).optional().nullable(), ar: z.string().trim().max(max).optional().nullable() })
    .refine((v) => Boolean((v.en && v.en.length) || (v.ar && v.ar.length)), { message: 'Provide the text in at least one language (en or ar)' });

const i18nStringOptional = (max = 500) =>
  z.object({ en: z.string().trim().max(max).optional().nullable(), ar: z.string().trim().max(max).optional().nullable() });

/**
 * Pick the text for `lang`, falling back to `fallback` and then to any available language.
 * Returns `{ text, language, fellBack }`.
 */
function pick(value, lang = 'en', fallback = 'en') {
  if (value === null || value === undefined) return { text: null, language: null, fellBack: false };
  if (typeof value === 'string') return { text: value, language: lang, fellBack: false };
  if (value[lang]) return { text: value[lang], language: lang, fellBack: false };
  if (value[fallback]) return { text: value[fallback], language: fallback, fellBack: true };
  const any = LOCALES.find((l) => value[l]);
  return any ? { text: value[any], language: any, fellBack: true } : { text: null, language: null, fellBack: false };
}

const t = (value, lang, fallback) => pick(value, lang, fallback).text;

/** Which languages have content for this localised value? */
const languagesOf = (value) => (value ? LOCALES.filter((l) => value[l] && String(value[l]).trim().length) : []);

/** Resolve the request language from `?lang=`, then `Accept-Language`, else the default. */
function requestLanguage(req, fallback = 'en') {
  const q = req.query && req.query.lang;
  if (q && LOCALES.includes(q)) return q;
  const header = (req.headers['accept-language'] || '').toLowerCase();
  if (header.startsWith('ar')) return 'ar';
  if (header.startsWith('en')) return 'en';
  return fallback;
}

module.exports = { LOCALES, i18nString, i18nStringOptional, pick, t, languagesOf, requestLanguage };
