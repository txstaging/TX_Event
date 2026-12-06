'use strict';

/**
 * Arabic "why" text for the API map (docs/api-map.html) — module: audit.
 * Merged by scripts/generate-api-html.js (npm run docs). Everything mechanical (auth, fields, which page calls it)
 * is read from the code; write here only what the code cannot say: why the endpoint exists and where it sits in the flow.
 *
 *   section.about  what this part of the system does (2–3 sentences)
 *   section.who    who uses it, from which app/page/screen
 *   section.flow   the order things normally happen in — one step per line, endpoints in `backticks`
 *   routes         'METHOD /v1/path' → why it exists + when it is called + what it changes (1–3 sentences)
 */
module.exports = {
  section: {
    about: 'سجل المراجعة هو الذاكرة اللي ما بتتمسحش للسيستم: كل عملية مهمة (تعديل إيفنت، استرداد فلوس، تغيير صلاحية، override على البوابة، وحتى كل طلب اترفض بسبب الصلاحية) بتتكتب هنا مع مين عملها وإمتى وإيه اللي اتغيّر. الموديولات التانية هي اللي بتكتب، والجزء ده بيقرا بس — مفيش endpoint يعدّل أو يمسح.',
    who: 'لوحة التحكم بس، صفحة Roles & Audit ← Audit (`/audit`). محتاج صلاحية `audit.read`، وعادةً بتكون مع صاحب المؤسسة ومدير الإيفنت.',
    flow: [
      'أي موديول بيعمل عملية حساسة بيكتب entry (غالبًا جوه نفس الـ transaction، فلو التسجيل فشل التغيير نفسه بيترجع) — مش من الـ API ده.',
      'المنظّم بيفتح صفحة Audit ← `GET /admin/events/:eventId/audit` بالفلاتر (مين، أي action، من تاريخ).',
      'بيدوس على سطر عشان يشوف التفاصيل (قبل ← بعد) ← `GET /admin/events/:eventId/audit/:id`.',
    ],
  },
  routes: {
    'GET /v1/admin/events/:eventId/audit':
      'عشان المنظّم يعرف «مين عمل إيه» على الإيفنت لما يحصل خلاف أو غلطة: مين رجّع فلوس، مين غيّر سعر تذكرة، مين دخّل حد من البوابة بالـ override. بيتنادى أول ما صفحة Audit تفتح ومع كل فلتر أو صفحة جديدة، وكمان مرة لملء قوائم الفلاتر (أسماء الفاعلين وأنواع العمليات).',
    'GET /v1/admin/events/:eventId/audit/:id':
      'القائمة بتورّي ملخّص بس؛ ده بيجيب السطر كامل بالقيمة قبل وبعد والـ correlation id والـ IP — اللي محتاجه عشان تتتبّع الطلب في اللوجز أو تثبت اللي حصل. بيتنادى لما تدوس على أي سطر في صفحة Audit.',
  },
};
