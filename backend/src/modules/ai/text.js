'use strict';

/**
 * Text matching helpers of the platform assistants (events assistant, app help). Questions and the texts they are
 * matched against go through the same `norm`, so spelling variants people really type meet:
 * «الإمارات» = «الامارات», «القاهرة» = «القاهره», «ملتقى» = «ملتقي», with or without diacritics.
 */

/** Lower-case; Arabic: drop diacritics and tatweel, أ/إ/آ → ا, ى → ي, ة → ه. */
const norm = (text) => String(text || '')
  .toLowerCase()
  .replace(/[ً-ْٰـ]/g, '')
  .replace(/[أإآ]/g, 'ا')
  .replace(/ى/g, 'ي')
  .replace(/ة/g, 'ه');

/** Words (letters/digits of any script) of an already normalised text. */
const words = (normalised) => String(normalised || '').match(/[\p{L}\p{N}]+/gu) || [];

/** One- or two-letter Arabic prefixes that glue to a noun: «بالرياض», «للرياض», «والرياض», «فالرياض». */
const PREFIX = /^[وبلفك]{1,2}$/;

/** Is `word` one of the tokens, allowing an Arabic preposition/conjunction glued in front of it? */
const hasWord = (tokens, word) => tokens.some((tok) => tok === word || (tok.endsWith(word) && PREFIX.test(tok.slice(0, tok.length - word.length))));

module.exports = { norm, words, hasWord };
