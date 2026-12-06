'use strict';

/**
 * Arabic "why" text for the API map (docs/api-map.html) — module: directory.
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
    about: 'الـ directory هو «محتوى الإيفنت» اللي مش أجندة: المتحدثين والـ mentors، الرعاة والعارضين وأكشاكهم (booths)، الأسئلة الشائعة (FAQ)، وصفحات المعلومات (معلومات عملية، شروط). كل سجل بيبدأ draft وما بيظهرش للحاضرين غير بعد publish، وكل حفظ بيزوّد `version` ويكتب revision وسطر في الـ audit، وبيبعت `content.changed` عشان فهرس الـ Copilot يتحدّث. وفيه كمان استيراد CSV للمتحدثين والشركاء، وبوابة صغيرة للشريك يعدّل بيانات شركته بنفسه.',
    who: 'المنظّم من لوحة التحكم: Event setup ← Speakers & Exhibitors (`/speakers`، `/speakers/:speakerId`، `/exhibitors`، `/exhibitors/:partnerId`، `/import`)، و Engagement & AI ← AI Copilot ← FAQ (`/ai/copilot/faq`). صفحة الجلسة (`/agenda/sessions/:sessionId`) وصفحة الخبر (`/news/:newsId`) بيقروا قوائم المتحدثين والشركاء عشان الاختيار منها. الحاضر من تطبيق الموبايل: M-11e Speakers و M-11f Venue map، والباقي (FAQ، الصفحات، الشركاء، البحث) endpoints عامة جاهزة للتطبيق. الشريك (مستخدم `exhibitor_admin` مربوط بـ contact) من مسارات `/partner/...`. صفحات المعلومات (`pages`) مالهاش شاشة في الـ console لسه.',
    flow: [
      'المنظّم: يضيف المتحدثين والشركاء واحد واحد ← `POST /admin/events/:eventId/speakers` و `POST /admin/events/:eventId/partners` (ولو العارض ليه كشك، الـ console بيدوّر عليه أو ينشئه ← `GET` / `POST /admin/events/:eventId/booths`).',
      'المنظّم: أو يرفع CSV كامل ← `POST /admin/events/:eventId/import/validate` يورّيه الصفوف السليمة والمكررة والناقصة، وبعدين `POST /admin/events/:eventId/import/commit` يدخّل السليم كـ drafts.',
      'المنظّم: يراجع ويعدّل ← `GET` / `PATCH /admin/events/:eventId/speakers/:id` و `.../partners/:id`، وكل تعديل بيتسجّل revision (`.../revisions`).',
      'المنظّم: ينشر ← `POST .../speakers/:id/publish` و `POST .../partners/:id/publish`؛ من هنا بس السجل يظهر في التطبيق ويبقى مؤهل لفهرس الـ Copilot (الـ drafts عمرها ما بتتفهرس).',
      'المنظّم: يضيف مسؤولي الشريك ← `POST /admin/events/:eventId/partners/:id/contacts` مع `invite: true` فيتعمل لهم حساب `exhibitor_admin` ودعوة بالإيميل.',
      'المنظّم: يكتب الـ FAQ وصفحات المعلومات وينشرها ← `POST /admin/events/:eventId/faq` ← `POST .../faq/:id/publish`، و `POST /admin/events/:eventId/pages` ← `POST .../pages/:id/publish`، ويعلّم السؤال «اتراجع النهارده» بـ `POST .../faq/:id/verify`.',
      'الشريك: يفتح بيانات شركته ← `GET /partner/events/:eventId/profile`، ويعدّل الوصف واللينكات واللوجو ← `PATCH /partner/events/:eventId/profile`.',
      'الحاضر: يتصفّح المتحدثين ← `GET /events/:eventId/speakers` (M-11e) ← `GET /events/:eventId/speakers/:id`، والرعاة والعارضين ← `GET /events/:eventId/partners`، والخريطة ← `GET /events/:eventId/map` (M-11f).',
      'الحاضر: يقرا الـ FAQ والصفحات ← `GET /events/:eventId/faq` و `GET /events/:eventId/pages/:slug`، أو يدوّر في كل المحتوى المنشور مرة واحدة ← `GET /events/:eventId/search`.',
    ],
  },
  routes: {
    // ── booths ──────────────────────────────────────────────
    'GET /v1/admin/events/:eventId/booths':
      'الأكشاك هي أماكن العارضين في المعرض (كود زي `B12` ومكانه في zone). في صفحة العارض الـ console بيكتب كود الكشك كنص، فقبل الحفظ بيجيب القائمة دي عشان يلاقي الكشك بنفس الكود ويربطه بدل ما يكرّره.',
    'POST /v1/admin/events/:eventId/booths':
      'بيتنادى من صفحة العارض وقت الحفظ لما الكود المكتوب مش موجود، فيتعمل كشك جديد ويتربط بالشريك في نفس الخطوة. الكود لازم يبقى فريد في الإيفنت (`BOOTH_CODE_TAKEN`) والـ zone لازم تكون من نفس الإيفنت.',
    'DELETE /v1/admin/events/:eventId/booths/:id':
      'لمسح كشك اتعمل بالغلط أو اتلغى من المعرض. مرفوض طول ما فيه شريك مربوط بيه (`BOOTH_IN_USE`) عشان العارض ما يفقدش مكانه في صمت. لسه مش مربوط في لوحة التحكم.',
    'GET /v1/admin/events/:eventId/booths/:id':
      'يجيب كشك واحد بالكود والـ zone وملاحظة المكان. لسه مش مربوط في لوحة التحكم؛ الـ console بيشتغل بالقائمة بس.',
    'PATCH /v1/admin/events/:eventId/booths/:id':
      'لتغيير كود الكشك أو نقله لـ zone تانية أو تعديل وصف مكانه، والتغيير بيوصل لكارت العارض في التطبيق علطول. لسه مش مربوط في لوحة التحكم.',

    // ── FAQ ─────────────────────────────────────────────────
    'GET /v1/admin/events/:eventId/faq':
      'الـ FAQ هي أهم مصدر بيجاوب منه الـ Copilot، فالمنظّم محتاج يشوف كل الأسئلة (draft ومنشور) وأي لغة ناقصة فيها. بيتنادى أول ما صفحة AI Copilot ← FAQ تفتح ومع البحث والفلاتر.',
    'POST /v1/admin/events/:eventId/faq':
      'إضافة سؤال جديد من صفحة FAQ. بيتحفظ draft فالحاضرين والـ Copilot ما بيشوفوهوش لحد ما يتنشر؛ لو المنظّم داس «حفظ ونشر» الـ console بينادي `publish` بعده علطول.',
    'DELETE /v1/admin/events/:eventId/faq/:id':
      'لمسح سؤال نهائيًا (بيفضل منه revision وسطر audit). بيطلّعه من فهرس الـ Copilot عن طريق `content.changed`. لسه مش مربوط في لوحة التحكم؛ البديل المتاح هناك هو التعديل.',
    'GET /v1/admin/events/:eventId/faq/:id':
      'يجيب سؤال واحد بلغاته وحالته. لسه مش مربوط في لوحة التحكم؛ صفحة FAQ بتعدّل من بيانات القائمة مباشرة.',
    'PATCH /v1/admin/events/:eventId/faq/:id':
      'تعديل نص السؤال أو الإجابة أو التصنيف من صفحة FAQ. كل تعديل بيزوّد `version` ويتحفظ revision، ولو السؤال منشور التعديل بيبان للحاضرين علطول ويتعاد فهرسته للـ Copilot.',
    'POST /v1/admin/events/:eventId/faq/:id/publish':
      'ده اللي بيخلّي السؤال يظهر في التطبيق ويدخل في إجابات الـ Copilot. صفحة FAQ بتناديه بعد الحفظ لما المنظّم يختار النشر.',
    'GET /v1/admin/events/:eventId/faq/:id/revisions':
      'تاريخ تعديلات السؤال (كل نسخة ومين عدّلها) عشان لو إجابة غلط وصلت للناس تعرف اتغيّرت إمتى ومن مين. لسه مش مربوط في لوحة التحكم.',
    'POST /v1/admin/events/:eventId/faq/:id/unpublish':
      'يرجّع السؤال draft لما الإجابة تبقى قديمة أو غلط، فيختفي من التطبيق ومن فهرس الـ Copilot من غير ما يتمسح. لسه مش مربوط في لوحة التحكم.',
    'POST /v1/admin/events/:eventId/faq/:id/verify':
      'بيختم تاريخ النهارده على السؤال (`lastVerifiedAt`) من غير ما يغيّر النص، معناه «حد راجع الإجابة دي وهي لسه صح». الـ Copilot بيعرض التاريخ ده مع الإجابة، والختم بيتسجّل كتعديل عادي (revision وإعادة فهرسة). لسه مش مربوط في لوحة التحكم.',

    // ── import ──────────────────────────────────────────────
    'POST /v1/admin/events/:eventId/import/commit':
      'الخطوة التانية في صفحة الاستيراد (`/import`) بعد ما المنظّم شاف تقرير الـ validate ووافق. السيرفر بيعيد الفحص بنفسه وبيدخّل الصفوف السليمة بس كـ drafts عليها `importBatchId` واحد، مع revision لكل سجل وسطر audit للدفعة كلها؛ ولسه محتاجين مراجعة ونشر.',
    'POST /v1/admin/events/:eventId/import/validate':
      'عشان المنظّم يعرف قبل ما يحفظ حاجة إيه اللي هيدخل وإيه اللي هيتساب ولِيه: صفوف ناقصة الاسم أو النوع، مكررة مع الموجود أو جوه الملف، أو فيها لينكات مش آمنة. بيتنادى في صفحة `/import` أول ما الملف يترفع، وما بيغيّرش أي حاجة في الداتا.',

    // ── pages ───────────────────────────────────────────────
    'GET /v1/admin/events/:eventId/pages':
      'صفحات المعلومات هي النصوص الثابتة للإيفنت (معلومات عملية، سياسات، شروط) اللي التطبيق بيفتحها بالـ `slug` والـ Copilot بيجاوب منها. ده قائمتها بالحالة واللغات الناقصة. لسه مش مربوط في لوحة التحكم.',
    'POST /v1/admin/events/:eventId/pages':
      'إنشاء صفحة معلومات جديدة كـ draft بـ `slug` فريد في الإيفنت (`PAGE_SLUG_TAKEN` لو متكرر). لسه مش مربوط في لوحة التحكم.',
    'DELETE /v1/admin/events/:eventId/pages/:id':
      'مسح صفحة نهائيًا؛ أي لينك في التطبيق على الـ `slug` ده هيرجع 404 وهتطلع من فهرس الـ Copilot. لسه مش مربوط في لوحة التحكم.',
    'GET /v1/admin/events/:eventId/pages/:id':
      'يجيب صفحة واحدة بالعنوان والمحتوى باللغتين للتعديل. لسه مش مربوط في لوحة التحكم.',
    'PATCH /v1/admin/events/:eventId/pages/:id':
      'تعديل نص الصفحة أو الـ `slug`، مع revision جديد؛ لو منشورة التعديل بيبان علطول ويتعاد فهرسته. لسه مش مربوط في لوحة التحكم.',
    'POST /v1/admin/events/:eventId/pages/:id/publish':
      'يخلّي الصفحة متاحة في التطبيق على `GET /events/:eventId/pages/:slug` وفي إجابات الـ Copilot. لسه مش مربوط في لوحة التحكم.',
    'GET /v1/admin/events/:eventId/pages/:id/revisions':
      'نسخ الصفحة القديمة ومين عدّل، مهمة خصوصًا للشروط والسياسات لما تحتاج تثبت النص كان إيه في وقت معيّن. لسه مش مربوط في لوحة التحكم.',
    'POST /v1/admin/events/:eventId/pages/:id/unpublish':
      'يرجّع الصفحة draft فتختفي من التطبيق ومن الـ Copilot من غير ما تتمسح. لسه مش مربوط في لوحة التحكم.',

    // ── partners ────────────────────────────────────────────
    'GET /v1/admin/events/:eventId/partners':
      'قائمة الرعاة والعارضين بالكشك وعدد الـ contacts والحالة، وهي الجدول الأساسي في صفحة `/exhibitors`. بتتنادى كمان عشان أرقام التابات وفلتر التصنيفات (في `/exhibitors` و `/speakers`)، ومن صفحة الخبر عشان تختار شريك تربط الخبر بيه.',
    'POST /v1/admin/events/:eventId/partners':
      'إنشاء شريك جديد (راعي أو عارض أو investor partner) من صفحة `/exhibitors/new`. بيتحفظ draft؛ لو اتكتب كود كشك الـ console بيجهّزه الأول، ولو المنظّم اختار النشر بينادي `publish` بعد الحفظ.',
    'DELETE /v1/admin/events/:eventId/partners/:id':
      'مسح شريك نهائيًا من صفحة `/exhibitors` (مع revision وسطر audit)، وبيختفي من التطبيق علطول. مصدر `exhibitors` في فهرس الـ Copilot تحديثه يدوي (`manual`) افتراضيًا، فبيتشال منه مع أول reindex.',
    'GET /v1/admin/events/:eventId/partners/:id':
      'يفتح صفحة تعديل الشريك بكل بياناته ومعاها الـ contacts وآخر التعديلات (revisions) عشان المنظّم يشوف مين غيّر إيه.',
    'PATCH /v1/admin/events/:eventId/partners/:id':
      'حفظ التعديلات من صفحة `/exhibitors/:partnerId` (الاسم، النوع، الـ tier، الكشك…). بيزوّد `version` ويتحفظ revision، ولو الشريك منشور التعديل بيبان في التطبيق علطول.',
    'POST /v1/admin/events/:eventId/partners/:id/contacts':
      'عشان الشركة يبقى ليها ناس مسؤولين عنها في الإيفنت. من صفحة الشريك المنظّم بيضيف اسم وإيميل، ولو اختار الدعوة السيستم بيدّي الشخص دور `exhibitor_admin` على الإيفنت ده (ولو حساب جديد بيبعتله دعوة بالإيميل)، وده اللي بيفتح له بوابة الشريك `/partner/events/:eventId/profile`.',
    'DELETE /v1/admin/events/:eventId/partners/:id/contacts/:contactId':
      'شيل شخص من مسؤولي الشركة من صفحة الشريك (لما يسيب الشركة مثلًا). بيتسجّل في الـ audit، ومن غير الـ contact ده ما يقدرش يفتح بوابة الشريك تاني حتى لو الدور لسه عنده.',
    'POST /v1/admin/events/:eventId/partners/:id/publish':
      'يخلّي الراعي أو العارض يظهر في التطبيق (قائمة الشركاء والبحث). صفحة الشريك بتناديه بعد الحفظ لما المنظّم يختار النشر.',
    'GET /v1/admin/events/:eventId/partners/:id/revisions':
      'كل نسخ الشريك بالترتيب ومين عملها. صفحة الشريك بتاخد ملخّص التعديلات من `GET .../partners/:id` نفسه، فالـ endpoint ده لسه مش مربوط في لوحة التحكم.',
    'POST /v1/admin/events/:eventId/partners/:id/unpublish':
      'يخفي الشريك من التطبيق من غير ما يتمسح (مثلًا لحد ما يتأكد التعاقد). بيتنادى من صفحة الشريك، والسجل بيرجع draft.',

    // ── speakers ────────────────────────────────────────────
    'GET /v1/admin/events/:eventId/speakers':
      'الجدول الأساسي في صفحة `/speakers`: كل متحدث بعدد جلساته واللغات الناقصة وآخر حد عدّل. نفس القائمة بتغذّي اختيار المتحدثين في صفحة الجلسة، واختيار «مرتبط بـ» في صفحة الخبر، وعدّاد التابات.',
    'POST /v1/admin/events/:eventId/speakers':
      'إضافة متحدث أو mentor من صفحة `/speakers/new`. بيتحفظ draft؛ لو المنظّم اختار النشر الـ console بينادي `publish` بعد الحفظ.',
    'DELETE /v1/admin/events/:eventId/speakers/:id':
      'مسح متحدث من صفحة `/speakers`. مرفوض طول ما هو مربوط بأي جلسة، والرد بيرجّع الجلسات دي (`SPEAKER_HAS_SESSIONS`) عشان المنظّم يشيله منها الأول؛ كده ما فيش جلسة بتفقد متحدثها في صمت.',
    'GET /v1/admin/events/:eventId/speakers/:id':
      'يجيب المتحدث بجلساته وتاريخ تعديلاته. بيتنادى لما صفحة التعديل `/speakers/:speakerId` تفتح، ومن صفحة `/speakers` لعرض التفاصيل.',
    'PATCH /v1/admin/events/:eventId/speakers/:id':
      'حفظ التعديلات من صفحة المتحدث. بيزوّد `version` ويكتب revision، ولو منشور التعديل بيبان علطول وبيتعاد بناء مصدر `agenda` في فهرس الـ Copilot.',
    'POST /v1/admin/events/:eventId/speakers/:id/publish':
      'يخلّي المتحدث يظهر في شاشة المتحدثين وفي تفاصيل جلساته في التطبيق. صفحة المتحدث بتناديه بعد الحفظ لما المنظّم يختار النشر.',
    'GET /v1/admin/events/:eventId/speakers/:id/revisions':
      'تاريخ نسخ المتحدث ومين عدّل. صفحة المتحدث بتاخد ملخّص التعديلات من `GET .../speakers/:id`، فده لسه مش مربوط في لوحة التحكم.',
    'POST /v1/admin/events/:eventId/speakers/:id/unpublish':
      'يخفي المتحدث من التطبيق ويرجّعه draft، وبيتنادى من قائمة `/speakers`. مرفوض لو هو في جلسات منشورة (`SPEAKER_IN_PUBLISHED_SESSIONS`)، عشان الجلسة ما تبانش في التطبيق بمتحدث مختفي.',

    // ── attendee (mobile) ───────────────────────────────────
    'GET /v1/events/:eventId/faq':
      'الأسئلة الشائعة المنشورة بلغة الحاضر مع تاريخ آخر مراجعة، عشان يلاقي الإجابة بنفسه من غير ما يسأل. مفيش شاشة في `MOBILE_APP.md` مربوطة بيه لحد دلوقتي.',
    'GET /v1/events/:eventId/map':
      'شاشة الخريطة M-11f: الأماكن والأدوار والقاعات والبوابات (للـ chips والتنقّل)، ولو الحاضر مسجّل دخول «جلستك التالية» بالقاعة والدور وكام دقيقة مشي من بوابته. البوابات ووقت المشي بيدخلهم المنظّم على الـ venue والـ room.',
    'GET /v1/events/:eventId/pages/:slug':
      'يفتح صفحة معلومات منشورة بالـ `slug` (معلومات عملية، شروط…) من لينك جوه التطبيق. الـ draft بيرجع 404. مفيش شاشة في `MOBILE_APP.md` مربوطة بيه لحد دلوقتي.',
    'GET /v1/events/:eventId/partners':
      'قائمة الرعاة والعارضين المنشورين مرتّبين بالـ tier مع كود الكشك، عشان الحاضر يعرف مين موجود ويروح لمين. مفيش شاشة في `MOBILE_APP.md` مربوطة بيه لحد دلوقتي.',
    'GET /v1/events/:eventId/partners/:id':
      'صفحة شريك واحد: الوصف واللينك ومكان الكشك (الـ zone والملاحظة) عشان الحاضر يوصله. مفيش شاشة في `MOBILE_APP.md` مربوطة بيه لحد دلوقتي.',
    'GET /v1/events/:eventId/search':
      'بحث واحد في كل المحتوى المنشور (جلسات، متحدثين، شركاء، FAQ، صفحات) بدل ما الحاضر يدوّر في كل قسم لوحده. البحث عن الناس مش هنا، ده في networking. مفيش شاشة في `MOBILE_APP.md` مربوطة بيه لحد دلوقتي.',
    'GET /v1/events/:eventId/speakers':
      'شاشة المتحدثين M-11e: المتحدثين المنشورين مع عدد جلساتهم المنشورة وخانة بحث بالاسم أو الشركة. إيميل المتحدث ما بيطلعش أبدًا.',
    'GET /v1/events/:eventId/speakers/:id':
      'بروفايل متحدث منشور بالـ bio واللينكات وجلساته المنشورة، لما الحاضر يدوس عليه من القائمة أو من جلسة. مفيش شاشة منفصلة له في `MOBILE_APP.md`.',
    'GET /v1/events/:eventId/venues':
      'شجرة المكان (venue ← zones ← rooms) مع العنوان والإحداثيات وملاحظات الإتاحة لذوي الاحتياجات، عشان الحاضر يعرف المكان قبل ما يوصل. شاشة الخريطة M-11f بتستخدم `GET /events/:eventId/map` بداله.',

    // ── partner self-service ────────────────────────────────
    'GET /v1/partner/events/:eventId/profile':
      'بوابة الشريك: الراعي أو العارض يشوف سجل شركته بس (الكشك والـ contacts والحالة)، ومستحيل يشوف شركة تانية. لسه مفيش واجهة ويب لبوابة الشريك بتناديه.',
    'PATCH /v1/partner/events/:eventId/profile':
      'عشان الشريك يحدّث الوصف واللينك واللوجو والتصنيف بنفسه بدل ما يبعتهم للمنظّم. بيتسجّل revision باسمه، ولو الشريك منشور التعديل بيبان في التطبيق علطول؛ الاسم والنوع والكشك بيفضلوا مع المنظّم. لسه مفيش واجهة ويب لبوابة الشريك بتناديه.',
  },
};
