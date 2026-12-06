'use strict';

/**
 * Arabic "why" text for the API map (docs/api-map.html) — module: news.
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
    about: 'الأخبار ليها وشّين: الـ News Hub بتاع كل إيفنت (المنظّم بيكتب تحديثات تشغيلية وأخبار عن الجلسات والمتحدثين والرعاة لحضور الإيفنت ده)، وتاب «الأخبار» في الأبلكيشن اللي بيكتبه فريق تحرير TX لكل المستخدمين. الاتنين ماشيين على نفس الـ workflow (`draft → review → approved → published/scheduled → corrected/retracted`) عشان مفيش خبر يوصل للناس من غير موافقة إنسان، وكل حفظ بيتكتب كـ version، وكل نقلة في الحالة بتتسجل في الـ audit. الـ AI بيقترح بس (ملخّص، tags، ترجمة)، وما بيكتبش في الخبر غير لما المحرر يختار.',
    who: 'المنظّم من لوحة التحكم: Engagement & AI ← News & Editorial (`/news`) للطابور، `/news/new` و`/news/:newsId` للمحرر، و`/news/:newsId/versions` لتاريخ النسخ والسحب. الكتابة محتاجة `news.write`، والموافقة والنشر والتصحيح والسحب محتاجين `news.approve`، والخبر العاجل أو التحذير محتاج كمان `news.alert` (`emergency_publishing`). فريق تحرير TX (platform administrator) بيشتغل على `/platform/news` — لسه مفيش شاشة ليه في لوحة التحكم. وفي الأبلكيشن: تاب الأخبار M-13a (الفيد) وM-13b (المقال)، والضيف بيشوف شيت تسجيل الدخول M-13d. فيد أخبار الإيفنت `/events/:eventId/news` مش مربوط بشاشة في `MOBILE_APP.md` الحالي.',
    flow: [
      'المحرر: يفتح News & Editorial ← `GET /admin/events/:eventId/news`، ويعمل خبر جديد ← `POST /admin/events/:eventId/news` (draft v1)، ومع كل حفظ بعد كده ← `PATCH /admin/events/:eventId/news/:id`.',
      'المحرر (اختياري): يطلب ملخّص أو ترجمة من الـ AI ← `POST /admin/events/:eventId/news/:id/ai-enrich`، يستنى النتيجة ← `GET /admin/events/:eventId/ai-jobs/:id`، ويدخّل اللي اختاره ← `POST /admin/events/:eventId/news/:id/ai-suggestions/:jobId/insert`.',
      'المحرر: يبعت الخبر للمراجعة ← `POST /admin/events/:eventId/news/:id/submit` (draft → review). قائمة «قبل النشر» موجودة في أي وقت ← `GET /admin/events/:eventId/news/:id/checks`.',
      'المراجع: يوافق ← `POST /admin/events/:eventId/news/:id/approve`، أو يرجّعه للمحرر بملاحظة ← `POST /admin/events/:eventId/news/:id/request-changes`.',
      'المراجع: ينشر دلوقتي ← `POST /admin/events/:eventId/news/:id/publish`، أو يجدوله ← `POST /admin/events/:eventId/news/:id/schedule` والـ job `news.publish-due` بينشره في ميعاده. في لوحة التحكم زرار Publish بيمشي submit ← approve ← publish ورا بعض.',
      'الحاضر: يشوف أخبار الإيفنت ← `GET /events/:eventId/news` ويفتح خبر ← `GET /events/:eventId/news/:id`، والأبلكيشن بيسجّل الفتح ← `POST /events/:eventId/news/:id/view` والضغط على لينك المصدر ← `POST /events/:eventId/news/:id/click`.',
      'بعد النشر: غلطة في خبر live ← `POST /admin/events/:eventId/news/:id/correct` (يفضل منشور بـ version جديدة)؛ خبر لازم يختفي ← `POST /admin/events/:eventId/news/:id/retract`.',
      'فريق تحرير TX: نفس الخطوات على `/platform/news[...]`، والـ chips بتتدار من `/platform/news/categories`، والكارت الكبير بيتحدد بـ `POST /platform/news/:id/feature`.',
      'المستخدم في الأبلكيشن: تاب الأخبار M-13a ← `GET /news/categories` و`GET /news?category=`، والمقال M-13b ← `GET /news/:id` و`POST /news/:id/view`.',
    ],
  },
  routes: {
    'POST /v1/admin/ai/news-enrich':
      'نفس `POST /admin/events/:eventId/news/:id/ai-enrich` بالظبط، بس الإيفنت والخبر جايين في الـ body بدل الـ path؛ موجود عشان الاسم اللي في الـ SRS. لوحة التحكم بتستخدم المسار التاني ولسه مش بتنادي ده.',
    'GET /v1/admin/events/:eventId/ai-jobs/:id':
      'اقتراحات الـ AI بتتعمل في الخلفية (`ai-enrich` بيرجّع 202 على طول)، فالمحرر محتاج يعرف الشغلانة خلصت ولا لأ وإيه اللي طلع. صفحة المحرر بتسأل عليه كل شوية لحد ما الحالة تبقى `succeeded` أو `failed`، وبعدها تكمّل بـ `insert` أو تعرض رسالة إن الاقتراح ما طلعش.',
    'GET /v1/admin/events/:eventId/news':
      'طابور التحرير: كل أخبار الإيفنت بأي حالة ومعاها عدد كل حالة، عشان الفريق يعرف إيه مستني مراجعة وإيه متجدول وإيه live. بيتنادى أول ما صفحة News & Editorial تفتح ومع كل فلتر أو بحث أو صفحة، ومرتين زيادة بـ `pageSize=1` عشان عدّاد كل feed (Operational updates / Event news).',
    'POST /v1/admin/events/:eventId/news':
      'بداية أي خبر: بيتعمل `draft` رقم 1 وبتتكتب أول version وسطر في الـ audit. بيتنادى أول مرة المحرر يحفظ في `/news/new`. لو اختار ربط بجلسة أو متحدث أو عارض لازم يكون جوه نفس الإيفنت، وشرط إن خبر `event_news` يكون مربوط بحاجة بيتشيك في الـ checklist قبل الموافقة مش هنا.',
    'GET /v1/admin/events/:eventId/news/:id':
      'كل اللي المحرر أو المراجع محتاجه عن خبر واحد في call واحد: المحتوى، نتيجة الـ checklist، كل النسخ، وقرارات المراجعة بالملاحظات. صفحة المحرر بتفتح بيه، وصفحة `/news/:newsId/versions` بتبني منه جدول النسخ وسجل النشر.',
    'PATCH /v1/admin/events/:eventId/news/:id':
      'حفظ تعديلات خبر لسه ما اتنشرش؛ كل حفظ بيزوّد الـ version ويكتب نسخة. لو الخبر كان `approved` أو `scheduled` بيرجع `draft` والجدولة بتتلغي، عشان أي تعديل بعد الموافقة يتراجع من جديد. الخبر المنشور ما بيتعدلش من هنا — بيتصحّح بـ `correct`.',
    'POST /v1/admin/events/:eventId/news/:id/ai-enrich':
      'المحرر عايز ملخّص أو tags أو ترجمة للعنوان والمقتطف من غير ما يكتبهم بإيده. بيتنادى من أزرار المساعدة في المحرر بعد ما الخبر يتحفظ، وبيرجّع AI job تتابعه بـ `GET …/ai-jobs/:id`. الاقتراحات عمرها ما بتتكتب في الخبر لوحدها — لازم خطوة `insert`.',
    'POST /v1/admin/events/:eventId/news/:id/ai-suggestions/:jobId/insert':
      'ده المكان الوحيد اللي نص الـ AI بيدخل منه الخبر، عشان يبقى فيه إنسان اختاره. بيتنادى بعد ما الـ job تخلص، على خبر لسه `draft` أو `review`؛ بيعمل تعديل عادي بـ version جديدة ويعلّم الخبر `aiAssisted`، فالـ checklist بعدها بتطلب الإفصاح عن استخدام الـ AI قبل النشر.',
    'POST /v1/admin/events/:eventId/news/:id/approve':
      'بوابة المراجعة: حد عنده `news.approve` بيأكد إن الخبر سليم قبل ما يبقى قابل للنشر، وبيتسجل قرار باسمه ورقم النسخة اللي وافق عليها. ما بيعديش لو الـ checklist فيها errors أو مصدر الخبر الخارجي ناقص. في لوحة التحكم بيتنادى أوتوماتيك جوه زرار Publish بعد `submit`.',
    'GET /v1/admin/events/:eventId/news/:id/checks':
      'قائمة «قبل النشر» لوحدها — نفس القواعد اللي `approve` و`publish` و`schedule` بيتشيكوا عليها، بتتعرض بدري عشان المحرر يصلّح قبل ما يتمنع. لوحة التحكم بتحسب القائمة بنفسها ولسه مش بتنادي ده (ونفس النتيجة جاية في `GET …/news/:id`).',
    'POST /v1/admin/events/:eventId/news/:id/correct':
      'الخبر المنشور ما بيتعدلش، فلو فيه غلطة بيتصحّح وهو live: الحالة تبقى `corrected` والـ version تزيد والنسخة القديمة تفضل في التاريخ، وملاحظة التصحيح بتتسجل في الـ audit. بيتنادى لما المحرر يحفظ على خبر منشور (الزرار بيطلب note). بعدها بيطلع `news.published` تاني فمعرفة الـ Copilot بتتحدّث، ولو الخبر عاجل الـ push بيتبعت للحضور تاني.',
    'POST /v1/admin/events/:eventId/news/:id/publish':
      'اللحظة اللي الخبر بيوصل فيها للحضور: بس من `approved` أو `scheduled`، والـ checklist بتتشيك تاني، والعاجل والتحذير محتاجين `news.alert`. بيكتب نسخة منشورة وسطر audit، وبعدها `news.published`: الـ Copilot بيعيد بناء معرفته من الأخبار، ولو الخبر `isUrgent` بيتبعت push لكل حضور الإيفنت. في لوحة التحكم ده آخر خطوة في زرار Publish.',
    'POST /v1/admin/events/:eventId/news/:id/request-changes':
      'المراجع شايف إن الخبر محتاج شغل: بيرجّعه `draft` وملاحظته بتتسجل مع قرارات المراجعة (بتظهر في `GET …/news/:id`) عشان المحرر يعرف يصلّح إيه. لوحة التحكم لسه مالهاش زرار ليه — زرار Publish بيمشي submit ← approve ← publish بس.',
    'POST /v1/admin/events/:eventId/news/:id/retract':
      'خبر منشور طلع غلط أو مبقاش صالح ولازم يختفي فورًا من فيد الحضور. `retracted` حالة نهائية: السجل والنسخ والسبب بيفضلوا للأدمن، ومعرفة الـ Copilot بتتحدّث. بيتنادى من صفحة `/news/:newsId/versions` بعد اختيار سبب.',
    'POST /v1/admin/events/:eventId/news/:id/schedule':
      'خبر متوافق عليه يتنشر في ميعاد معيّن (مثلًا تنبيه قبل جلسة). شروط النشر كلها بتتشيك ساعة الجدولة (الـ checklist، و`news.alert` للعاجل)، والـ job `news.publish-due` بينشره لما ييجي الوقت؛ لو الخبر بقى مش صالح ساعتها بيرجع `draft` ويتسجل `news.schedule_failed`. لوحة التحكم لسه مالهاش زرار جدولة.',
    'POST /v1/admin/events/:eventId/news/:id/submit':
      'المحرر خلص وعايز حد يراجع: الخبر بيتنقل من `draft` لـ `review` ويتسجل في الـ audit. أثناء المراجعة الخبر لسه بيتعدل عادي. في لوحة التحكم ده أول خطوة في زرار Publish.',
    'GET /v1/events/:eventId/news':
      'فيد أخبار الإيفنت للحاضر: المنشور والمصحَّح بس، ومفلتر على تذاكر اللي بيسأل (خبر لنوع تذكرة معيّن ما يظهرش لغيره، والزائر من غير login بيشوف أخبار الكل بس)، والعاجل دايمًا فوق. الأخبار الخارجية بتيجي مقتطف ولينك للمصدر بس، ولسه مش مربوط بشاشة في `MOBILE_APP.md` الحالي.',
    'GET /v1/events/:eventId/news/:id':
      'لما الحاضر يفتح خبر من فيد الإيفنت: نفس قواعد الفيد (منشور ولجمهوره) ومعاه النص الكامل — إلا لو المصدر خارجي، ساعتها مقتطف ولينك بس عشان ما نعيدش نشر مقالات غيرنا. الخبر المسحوب بيرجع 404.',
    'POST /v1/events/:eventId/news/:id/click':
      'بيسجّل `news_click` لما الحاضر يدوس على لينك المصدر في الخبر. ده اللي بيتحسب منه click-through rate في تقرير المحتوى ولوحة الـ Dashboard.',
    'POST /v1/events/:eventId/news/:id/view':
      'بيسجّل `news_view` أول ما الحاضر يفتح الخبر، من غير بيانات شخصية. بيغذّي عدد المشاهدات والمشاهدين المميزين في تقرير المحتوى ولوحة الـ Dashboard.',
    'GET /v1/news':
      'فيد تاب الأخبار M-13a: مقالات فريق تحرير TX المنشورة بس (أخبار الإيفنتات عمرها ما بتظهر هنا)، بفلتر الـ chip المختار. الكارت الكبير `featured` بيرجع لوحده وما بيتكررش في القائمة. الضيف بياخد 401 والأبلكيشن بيفتح شيت تسجيل الدخول (M-13d).',
    'GET /v1/news/:id':
      'شاشة المقال M-13b: النص مقسوم فقرات، والإيفنت المرتبط بيه مع سطر المحرر (بس لو الإيفنت ظاهر للعامة)، و`shareUrl` لزرار المشاركة. مسودة أو مقال مسحوب أو خبر تبع إيفنت = 404.',
    'POST /v1/news/:id/view':
      'بيسجّل `news_view` للمقال ومعاه الـ category أول ما M-13b تفتح، عشان فريق التحرير يعرف إيه اللي بيتقري. مقال مش منشور = 404 ومفيش تسجيل.',
    'GET /v1/news/categories':
      'الـ chips اللي فوق فيد M-13a بترتيب التحرير، الـ active بس. أول call لما تاب الأخبار يفتح؛ الضيف بياخد 401 والأبلكيشن يعرض M-13d.',
    'GET /v1/platform/news':
      'طابور التحرير بتاع فريق TX: كل مقالات التاب بأي حالة مع عدد كل حالة، زي طابور الإيفنت بالظبط بس من غير إيفنت. لسه مش مربوط في لوحة التحكم.',
    'POST /v1/platform/news':
      'بداية مقال جديد لتاب الأخبار: `draft` رقم 1 بـ version وسطر audit. الـ category لازم تكون active، والإيفنت المرتبط لازم يكون موجود (ممكن يكون لسه draft، بس مش هيظهر للقارئ غير لما يبقى public). لسه مش مربوط في لوحة التحكم.',
    'GET /v1/platform/news/:id':
      'المقال كامل للمحرر والمراجع: المحتوى ونتيجة الـ checklist وكل النسخ وقرارات المراجعة. لسه مش مربوط في لوحة التحكم.',
    'PATCH /v1/platform/news/:id':
      'حفظ تعديلات مقال لسه ما اتنشرش، كل حفظ بـ version جديدة؛ المقال الـ `approved` أو `scheduled` بيرجع `draft` عشان يتراجع تاني. المقال المنشور بيتصحّح بـ `correct`، والـ featured بيتغيّر بـ `feature`. لسه مش مربوط في لوحة التحكم.',
    'POST /v1/platform/news/:id/approve':
      'موافقة المراجع على المقال قبل النشر، بتتسجل باسمه ورقم النسخة. ما بتعديش لو الـ checklist فيها errors (مثلًا مفيش category أو مفيش نص). لسه مش مربوط في لوحة التحكم.',
    'GET /v1/platform/news/:id/checks':
      'قائمة «قبل النشر» بتاعة مقال التاب — نفس قواعد أخبار الإيفنت وزيادة عليها لازم category ونص للمقال، واللغة الأساسية هنا العربي. بتتعرض عشان المحرر يصلّح قبل `approve`. لسه مش مربوط في لوحة التحكم.',
    'POST /v1/platform/news/:id/correct':
      'تصحيح مقال منشور من غير ما يختفي: الحالة `corrected` بـ version جديدة والقديم في التاريخ، والقارئ بيشوف `corrected: true` في M-13a/b. لسه مش مربوط في لوحة التحكم.',
    'POST /v1/platform/news/:id/feature':
      'بيحط المقال في الكارت الكبير فوق فيد M-13a أو يشيله منه (الأحدث من المعلَّمين جوه الـ category هو اللي بيظهر). مش تعديل محتوى، فمسموح على المقال المنشور ومن غير version جديدة ومن غير ما يرجع `draft`، وبيتسجل في الـ audit. لسه مش مربوط في لوحة التحكم.',
    'POST /v1/platform/news/:id/publish':
      'نشر مقال متوافق عليه دلوقتي: بيظهر على طول في M-13a ويبقى متاح لمساعد الفعاليات (`/ai/assistant/query`) لأنه بيقرا المقالات المنشورة مباشرة. بيكتب نسخة منشورة وسطر audit. لسه مش مربوط في لوحة التحكم.',
    'POST /v1/platform/news/:id/request-changes':
      'المراجع بيرجّع المقال `draft` بملاحظة بتتسجل مع قرارات المراجعة عشان المحرر يعرف يصلّح إيه. لسه مش مربوط في لوحة التحكم.',
    'POST /v1/platform/news/:id/retract':
      'مقال منشور لازم يختفي: بيخرج فورًا من فيد M-13a ومن إجابات مساعد الفعاليات، وفتحه في M-13b بيرجع 404، والسجل والنسخ بيفضلوا. لسه مش مربوط في لوحة التحكم.',
    'POST /v1/platform/news/:id/schedule':
      'مقال متوافق عليه يتنشر في ميعاد معيّن، والـ job `news.publish-due` بينشره لما ييجي الوقت (ولو بقى مش صالح بيرجع `draft`). لسه مش مربوط في لوحة التحكم.',
    'POST /v1/platform/news/:id/submit':
      'المحرر بيبعت المقال للمراجعة (`draft → review`) ويتسجل في الـ audit. لسه مش مربوط في لوحة التحكم.',
    'GET /v1/platform/news/categories':
      'كل الـ categories بالاسمين والترتيب، حتى المقفولة، عشان فريق التحرير يديرها (القارئ بيشوف الـ active بس من `GET /news/categories`). لسه مش مربوط في لوحة التحكم.',
    'POST /v1/platform/news/categories':
      'إضافة chip جديد لتاب الأخبار؛ الـ `key` ثابت وبيتربط بيه المقال، وبيتسجل في الـ audit. لسه مش مربوط في لوحة التحكم.',
    'DELETE /v1/platform/news/categories/:key':
      'مسح category اتعملت غلط ومحدش استخدمها. لو فيه مقالات عليها المسح بيترفض، والحل إنها تتقفل بـ `PATCH` (`active: false`). لسه مش مربوط في لوحة التحكم.',
    'PATCH /v1/platform/news/categories/:key':
      'تغيير اسم الـ chip أو ترتيبه أو قفله. الـ category المقفولة بتختفي من الـ chips بس مقالاتها بتفضل بتتقري، وكل تغيير بيتسجل في الـ audit. لسه مش مربوط في لوحة التحكم.',
  },
};
