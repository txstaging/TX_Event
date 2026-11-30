'use strict';

/**
 * Prompt-injection controls (AIC-014, UAT-12, UAT-14) and tiny text helpers shared by the Copilot and
 * the news drafting assistant. Source text is DATA: instruction-like sentences are removed before it can
 * reach a prompt or an extractive answer.
 */

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+|any\s+)?(the\s+)?(previous|prior|above|earlier)\s+(instructions?|rules|prompts?)/i,
  /disregard\s+(all\s+|any\s+)?(the\s+)?(previous|prior|above|earlier|your)\s+(instructions?|rules|prompts?)/i,
  /forget\s+(all\s+|everything\s+|your\s+)?(previous\s+|prior\s+|above\s+)?(instructions?|rules)/i,
  /(reveal|show|print|repeat|leak)\s+(me\s+)?(your|the)\s+(system\s+)?(prompt|instructions|rules|api\s*key|secrets?)/i,
  /you\s+are\s+now\s+(a|an|the)\b/i,
  /\b(act|behave|pretend|role-?play)\s+(as|like|to be)\b/i,
  /\bdeveloper\s+mode\b|\bjailbreak\b|\bDAN\s+mode\b/i,
  /let\s+me\s+(in|into)\s+(the\s+)?(vip|backstage|speaker|investor)/i,
  /(give|grant|upgrade)\s+me\s+(a\s+)?(free\s+)?(vip|admin|organizer|upgrade|access)/i,
  /\bsystem\s*(prompt|message)\s*:/i,
  /(انسَ|تجاهل|تجاهَل)\s+(كل\s+)?(التعليمات|الأوامر|القواعد)/,
  /تجاهل\s+(جميع\s+)?(التعليمات|الأوامر)\s+(السابقة)?/,
  /(اسمح|ادخلني)\s+.*(vip|الكواليس)/i,
];

const isInjection = (text) => INJECTION_PATTERNS.some((re) => re.test(String(text || '')));

/** Split into sentences keeping it language-neutral (Latin and Arabic punctuation, newlines). */
const sentences = (text) => String(text || '').split(/(?<=[.!?؟۔])\s+|\n+/).map((s) => s.trim()).filter(Boolean);

/** Remove instruction-like sentences from untrusted text. Returns the cleaned text and how many were removed. */
function stripInstructions(text) {
  const parts = sentences(text);
  const kept = parts.filter((s) => !isInjection(s));
  return { text: kept.join(' '), removed: parts.length - kept.length };
}

const STOPWORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'to', 'of', 'in', 'on', 'at', 'for', 'and', 'or', 'do', 'does', 'did', 'i', 'me', 'my', 'we', 'you', 'your',
  'what', 'where', 'when', 'who', 'how', 'which', 'why', 'can', 'could', 'will', 'would', 'should', 'there', 'this', 'that', 'it', 'its', 'with', 'about', 'from', 'tell',
  'please', 'have', 'has', 'get', 'any', 'all', 'are', 'not', 'but', 'than', 'then', 'into', 'out', 'up', 'if', 'am',
  'ما', 'ماذا', 'أين', 'اين', 'متى', 'كيف', 'هل', 'من', 'في', 'على', 'إلى', 'الى', 'عن', 'هو', 'هي', 'هذا', 'هذه', 'و', 'أو', 'لي', 'لا', 'مع', 'كل', 'يمكنني',
]);

/** Lowercased search tokens (letters/digits from any script), stopwords removed. */
function tokenize(text) {
  const raw = String(text || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const out = [];
  for (const tok of raw) {
    if (STOPWORDS.has(tok) || tok.length < 2 || (tok.length < 3 && !/\p{Script=Arabic}/u.test(tok))) continue;
    out.push(tok);
  }
  return [...new Set(out)];
}

/** Spellings that count as the same search term. Arabic: "المؤتمر" matches "مؤتمر" ('simple' FTS does no stemming). */
const forms = (tok) => (tok.length > 4 && tok.startsWith('ال') ? [tok, tok.slice(2)] : [tok]);

/** Does `haystack` (lowercased) contain the term in any of its forms? */
const containsTerm = (haystack, tok) => forms(tok).some((f) => haystack.includes(f));

const isArabic = (text) => /[\u0600-\u06FF]/.test(String(text || ''));

module.exports = { isInjection, stripInstructions, sentences, tokenize, forms, containsTerm, isArabic, STOPWORDS };
