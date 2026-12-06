'use strict';

/**
 * Arabic "why" text for the API map (docs/api-map.html) — module: ai.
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
    about: 'الجزء ده فيه تلات مساعدين: الـ Copilot جوه الإيفنت (بيجاوب من محتوى الإيفنت المنشور بس، وكل إجابة معاها مصادرها ودرجة ثقتها)، ومساعد الفعاليات اللي بيدوّر في كل الإيفنتات العامة وأخبار TX، ومساعد «مساعدة التطبيق» اللي بيرد من قواعد ثابتة من غير أي model. وفيه كمان جانب المنظّم: تشغيل وقفل الـ Copilot، اختيار مصادر المعرفة، متابعة الأرقام والـ diagnostics، وطلب ميزانية الـ AI اللي فريق المنصة بس هو اللي بيعتمدها.',
    who: 'المنظّم من لوحة التحكم: Engagement & AI ← AI Copilot (`/ai/copilot`) وتاباته Sources (`/ai/copilot/sources`) و Fallback (`/ai/copilot/fallback`) و Diagnostics (`/ai/copilot/diagnostics`)؛ محتاج `ai.read` / `ai.write`، وطلب الميزانية محتاج `ai.budget.request`. الحاضر من تطبيق الموبايل: M-11k Copilot in event، و M-13c AI events assistant، و M-13e Copilot — app help (ده شغال من غير تسجيل دخول). اعتماد الميزانية لـ platform admin بس (`ai.budget.set`).',
    flow: [
      'المنظّم: يفتح صفحة AI Copilot ← `GET /admin/events/:eventId/ai/config` و `GET /admin/events/:eventId/ai/status` (الحالة، أسئلة النهارده، نسبة الـ grounded، الميزانية).',
      'المنظّم: يختار المصادر اللي الـ Copilot يجاوب منها ← `GET /admin/events/:eventId/ai/knowledge-sources` ثم `PATCH .../ai/knowledge-sources/:type`؛ ولو عايز يحدّث الفهرس فورًا ← `POST .../ai/knowledge/reindex`.',
      'المنظّم: يشغّل أو يقفل الـ Copilot ← `PATCH /admin/events/:eventId/ai/config`. لو الميزانية مش كفاية يطلب سقف جديد ← `POST .../ai/budget-request`، و platform admin يعتمده ← `POST /platform/events/:eventId/ai/budget`.',
      'السيستم: أي نشر أو تعديل في الأجندة أو الـ FAQ أو الصفحات أو الأخبار بيحدّث الفهرس لوحده (عن طريق `content.changed`)، وفيه job ليلي `ai.refresh-knowledge` كشبكة أمان — مش من الـ API ده.',
      'الحاضر: يفتح الـ Copilot جوه الإيفنت (M-11k) ← `GET /events/:eventId/copilot/help` (الاقتراحات والأسئلة السريعة)، ويسأل ← `POST /ai/copilot/query`، ويقيّم الإجابة ← `POST /ai/copilot/queries/:queryId/feedback`.',
      'الحاضر: لو الإجابة اقترحت action (مقفول في الإصدار الأول) يأكّده ← `POST /ai/actions/confirm`.',
      'الحاضر: يسأل عن فعاليات بشكل عام أو عن خبر (M-13c) ← `POST /ai/assistant/query`، أو يسأل عن التطبيق والحجز والتذاكر (M-13e) ← `GET /ai/help/topics` ثم `POST /ai/help/query`.',
      'المنظّم: يتابع اللي حصل ← `GET /admin/events/:eventId/ai/fallbacks` (الأسئلة اللي ما اتجاوبتش ولِيه) و `GET .../ai/diagnostics` (سطر لكل إجابة).',
    ],
  },
  routes: {
    // ── organizer ───────────────────────────────────────────
    'POST /v1/admin/events/:eventId/ai/budget-request':
      'المنظّم ما يقدرش يغيّر سقف صرف الـ AI بنفسه، فده طريقه يطلب سقف شهري جديد من فريق المنصة. بيتنادى من نافذة «طلب ميزانية» في صفحة AI Copilot؛ الطلب بيتحفظ معلّق ويتسجّل في الـ audit، وما بيتطبّقش غير لما platform admin ينادي `POST /platform/events/:eventId/ai/budget`.',
    'GET /v1/admin/events/:eventId/ai/config':
      'إعدادات الـ Copilot للإيفنت: شغال ولا لأ، answer-only، الـ timeout، حد الأسئلة في الساعة، لينك صفحة المساعدة، والميزانية (للقراءة بس). صفحة AI Copilot بتناديه مع `ai/status` أول ما تفتح (عن طريق `AsyncView load="copilot"`)، ولو الشهر خلص الاستهلاك بيتصفّر هنا.',
    'PATCH /v1/admin/events/:eventId/ai/config':
      'عشان المنظّم يتحكّم في الـ Copilot: يقفله أو يشغّله، أو يغيّر الـ timeout وقواعد الـ fallback. صفحة AI Copilot بتناديه من مفتاح التشغيل؛ القفل معناه إن كل سؤال بيرجع fallback من غير ما يتجاوب. التغيير بيتسجّل في الـ audit، وحقول الميزانية مرفوضة هنا، و `answerOnly: false` مرفوض في الإصدار ده.',
    'GET /v1/admin/events/:eventId/ai/diagnostics':
      'سطر لكل إجابة اتقالت: درجة الثقة، المصادر والأدوات اللي اتستخدمت، الـ latency، التكلفة، سبب الـ fallback، والتقييم أو البلاغ — عشان المنظّم يفهم الإجابات الضعيفة جت منين. صفحة Diagnostics بتناديه بالفلاتر والصفحات؛ نص السؤال والإجابة ما بيظهرش إلا لو السيرفر شغال بـ `AI_STORE_TRANSCRIPTS=true`.',
    'GET /v1/admin/events/:eventId/ai/fallbacks':
      'بيورّي قواعد الـ fallback (لينك المساعدة، الـ timeout، حد الأسئلة) وعدد المرات اللي الحاضرين خدوا فيها fallback بدل إجابة متجمّعة بالسبب (مفيش مصدر، timeout، الميزانية خلصت…). صفحة Fallback بتناديه أول ما تفتح، وده اللي بيقول للمنظّم محتاج يضيف FAQ عن إيه.',
    'GET /v1/admin/events/:eventId/ai/knowledge-sources':
      'المصادر اللي الـ Copilot يقدر يجاوب منها (agenda، venue، faq، info_pages، news، exhibitors، ticket_rules) وكل واحد داخل ولا لأ، وقاعدة التحديث، وعدد العناصر وآخر فهرسة. صفحة Sources بتناديه أول ما تفتح؛ أول مرة للإيفنت بيتعمل الصفوف بالقيم الافتراضية.',
    'PATCH /v1/admin/events/:eventId/ai/knowledge-sources/:type':
      'لما المنظّم يدخّل أو يطلّع مصدر من إجابات الـ Copilot (مثلًا يمنع بيانات العارضين) أو يغيّر قاعدة تحديثه. صفحة Sources بتناديه من مفتاح كل مصدر، وبعدها المصدر بيتعاد بناؤه في الفهرس علطول ويتسجّل في الـ audit. `ticket_rules` مقفول لأن قواعد التذاكر بتيجي من الـ backend مش من نص.',
    'POST /v1/admin/events/:eventId/ai/knowledge/reindex':
      'إعادة بناء الفهرس يدوي: الطريقة الوحيدة اللي بتحدّث المصادر اللي قاعدتها `manual` (زي `exhibitors` افتراضيًا)، ومفيدة لما المنظّم يشك إن الـ Copilot شايف بيانات قديمة. بيبني من المنشور بس ويتسجّل في الـ audit. لسه مش مربوط في لوحة التحكم.',
    'GET /v1/admin/events/:eventId/ai/status':
      'الكروت اللي فوق في صفحة AI Copilot: أسئلة النهارده، نسبة الإجابات الـ grounded، عدد الـ fallbacks، الـ p95 latency، ونسبة الميزانية المستخدمة. بيتنادى مع `ai/config` أول ما الصفحة تفتح، وده اللي بيقول للمنظّم الـ Copilot شغال كويس ولا لأ.',

    // ── attendee ────────────────────────────────────────────
    'POST /v1/ai/actions/confirm':
      'الـ Copilot ممكن يقترح action (حاليًا «احفظ الجلسة» بس)، لكن ما بينفّذش حاجة لوحده: الحاضر لازم يأكّد بالـ token، والسيرفر بيعيد يتأكد إنه صاحب الاقتراح وإن صلاحيته ما خلصتش وإن تذكرته تسمح بالجلسة قبل ما يحفظها ويسجّل في الـ audit. في الإصدار الأول الـ Copilot answer-only، فمفيش اقتراحات بتطلع والتأكيد بيرجع `409 ACTIONS_DISABLED`.',
    'POST /v1/ai/assistant/query':
      'مساعد شاشة M-13c: الحاضر يسأل بالعربي العادي («فعاليات في القاهرة الشهر الجاي»، «المناسب لي»، «قارن بين الفعاليتين») أو يدوس «اسأل المساعد عن هذا الخبر» من خبر. الفعاليات والأخبار اللي في الرد جاية من الداتابيز مش من الـ model، والـ `conversationId` بيخلّي السؤال التالي يرجع للإجابة اللي قبلها؛ كل سؤال بيتسجّل في الـ diagnostics.',
    'POST /v1/ai/copilot/queries/:queryId/feedback':
      'تقييم الإجابة (مفيدة / مش مفيدة) أو «بلّغ عن الإجابة» تحت أي إجابة، عشان المنظّم يعرف الإجابات الغلط أو غير الآمنة. بيتنادى بعد ما الحاضر يقيّم إجابة هو اللي سألها؛ البلاغ بيعلّم الإجابة `flagged` فتظهر بفلتر Diagnostics في لوحة التحكم.',
    'POST /v1/ai/copilot/query':
      'قلب شاشة M-11k: الحاضر يسأل عن الإيفنت («أين جلستي التالية؟»، «متى الغداء؟») والإجابة مبنية على المحتوى المنشور والأدوات الثابتة بس، مع المصادر وزراير زي «تفاصيل الجلسة» و «افتح الخريطة». لو مفيش مصدر أو الـ provider وقع أو الميزانية خلصت أو الـ Copilot مقفول، الحاضر بياخد fallback صريح بدل إجابة مخترعة؛ كل سؤال بيتسجّل في الـ diagnostics، واستهلاك الـ provider (لو فيه model متوصّل) بيتخصم من الميزانية.',
    'POST /v1/ai/help/query':
      'مساعد شاشة M-13e للأسئلة عن التطبيق نفسه (التذكرة ما وصلتش، الاسترداد، الدفع لاحقًا، إخفاء اسمي). الرد من قواعد مكتوبة في `help.kb.js` أو من FAQ مركز المساعدة، من غير أي model، فما ينفعش يقول سياسة غلط؛ وبيرجّع زراير تفتح الشاشة المناسبة أو تواصل مع الدعم لو ما لقاش إجابة.',
    'GET /v1/ai/help/topics':
      'الأسئلة المقترحة اللي بتظهر كـ chips أول ما شاشة M-13e تفتح، عشان الحاضر يدوس بدل ما يكتب؛ كل chip بيتبعت لـ `POST /ai/help/query`. شغال من غير تسجيل دخول.',
    'GET /v1/events/:eventId/copilot/help':
      'بيجهّز شيت الـ Copilot في M-11k قبل أول سؤال: الـ Copilot شغال ولا لأ، الـ chips تحت خانة الكتابة (بتتبعت لـ `POST /ai/copilot/query`)، أسئلة سريعة بإجابات ثابتة ولينكات جوه التطبيق، ولينك صفحة المساعدة.',

    // ── platform ────────────────────────────────────────────
    'POST /v1/platform/events/:eventId/ai/budget':
      'الصرف على الـ AI قرار فريق المنصة مش المنظّم، فده اللي بيحدّد السقف الشهري للإيفنت: يا إما رقم صريح، يا إما يعتمد الطلب المعلّق من `ai/budget-request` ويمسحه. بيتسجّل في الـ audit. لسه مش مربوط في أي واجهة ويب.',
  },
};
