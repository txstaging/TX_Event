'use strict';

/**
 * Arabic "why" text for the API map (docs/api-map.html) — module: events.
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
    about: 'الإيفنت هو الوحدة اللي كل حاجة تانية في السيستم متعلّقة بيها: التذاكر والأجندة والمتحدثين والإشعارات والبوابة. الجزء ده بيعمل الإيفنت ويمشّيه في دورة حياته (draft ← published ← open ← closed ← archived) مع نسخة محفوظة لكل تعديل، وبيعرّف المكان نفسه: venues وzones وrooms وtracks. وفي الناحية التانية هو اللي بيعرض الإيفنتات للجمهور في تطبيق الموبايل: الـ Home والـ Explore وصفحة الإيفنت وصفحة المنظّم.',
    who: 'لوحة التحكم: Event setup ← Events (`/events`، `/events/new`، `/events/:eventId`، `/events/:eventId/edit`)، وEvent setup ← Agenda & Sessions ← Tracks, rooms & session types (`/agenda/setup`) للقاعات والـ tracks. تقريبًا كل صفحة في اللوحة بتقرا `GET /admin/events/:eventId` عشان تعرف المنطقة الزمنية وصلاحيات المستخدم. إنشاء إيفنت لصاحب المؤسسة بس (أو أدمن المنصة باسم مؤسسة). تطبيق الحضور: M-05 Home، M-08a Explore، M-08d صفحة الاهتمام، M-07 تفاصيل الإيفنت، M-08e صفحة المنظّم — وكلها شغالة من غير تسجيل دخول.',
    flow: [
      'المنظّم: صاحب المؤسسة بيعمل الإيفنت من wizard `/events/new` ← `POST /admin/events` (بيتولد draft ومعاه أنواع الجلسات الافتراضية وإعدادات الـ AI)، والخطوة التانية في نفس الـ wizard بتضيف المكان الرئيسي والـ tracks ← `POST /admin/events/:eventId/venues` و`POST /admin/events/:eventId/tracks`.',
      'المنظّم: بيقسّم المكان لـ zones وقاعات عشان الجلسات تتحط فيها ← `POST /admin/events/:eventId/zones` و`POST /admin/events/:eventId/rooms` (صفحة `/agenda/setup`).',
      'المنظّم: بيكمّل البيانات (الوصف، البراند، الشروط والخصوصية بالعربي والإنجليزي، الاهتمامات) ← `PATCH /admin/events/:eventId`، وكل حفظ بيطلع نسخة جديدة في `GET /admin/events/:eventId/versions`.',
      'المنظّم: بيشوف قائمة الجاهزية (جوه `GET /admin/events/:eventId` أو لوحدها `GET /admin/events/:eventId/readiness`) ولما تبقى خضرا بينشر ← `POST /admin/events/:eventId/status` بـ `to: published`. الإيفنت كده بيظهر في التطبيق بس البيع لسه مقفول.',
      'المنظّم: بيفتح البيع ← نفس الـ endpoint بـ `to: open`، وبعد الإيفنت `closed`، وفي الآخر `archived` (قراءة بس).',
      'الحاضر: بيفتح التطبيق على الـ Home ← `GET /home` (الشائع، فعالياتي الجاية، المقترح، الاهتمامات).',
      'الحاضر: بيدوّر أو يفلتر في Explore أو صفحة اهتمام ← `GET /events`.',
      'الحاضر: بيفتح صفحة إيفنت ← `GET /events/:eventId`، وممكن يضيفه لتقويم الموبايل ← `GET /events/:eventId/calendar.ics`، أو يدوس على اسم المنظّم ← `GET /organizers/:orgId`.',
    ],
  },
  routes: {
    'GET /v1/admin/events':
      'الشاشة الأولى للموظف بعد الدخول: بتورّيه الإيفنتات اللي ليه دور عليها بس (دور على المؤسسة كلها يشوف كل إيفنتاتها، دور على إيفنت يشوف الإيفنت ده). بتتنادى من صفحة Events (`/events`) مع كل فلتر حالة أو بحث، والـ `statusCounts` هي اللي بتملا عدّادات التابات.',
    'POST /v1/admin/events':
      'بداية أي إيفنت. بتتنادى من wizard `/events/new` لما صاحب المؤسسة يدوس Create، والإيفنت بيتولد دايمًا draft ومعاه البيانات الافتراضية اللي باقي الموديولات محتاجاها (أنواع الجلسات، إعدادات الـ AI وسياسة الـ matching ومصادر المعرفة) وأول نسخة في سجل النسخ. الإعدادات اللي ما اتبعتتش (اللغة، المنطقة الزمنية، العملة، البراند، الشروط) بتتاخد من إعدادات المؤسسة.',
    'GET /v1/admin/events/:eventId':
      'الـ endpoint اللي أغلب صفحات اللوحة بتبدأ بيه: بيرجّع الإيفنت مع `permissions` (عشان الواجهة تخبّي الزراير اللي المستخدم مش مسموح له بيها) والمنطقة الزمنية اللي بتتعرض بيها المواعيد. صفحة تفاصيل الإيفنت (`/events/:eventId`) بتاخد منه كمان قائمة الجاهزية والأماكن وآخر 5 نسخ في طلب واحد.',
    'PATCH /v1/admin/events/:eventId':
      'تعديل بيانات الإيفنت من صفحة `/events/:eventId/edit`. كل حفظ بيزوّد رقم النسخة ويحفظ snapshot ويتسجل في الـ audit. بعد النشر البيانات اللي بتعرّف الإيفنت (الاسم، الـ slug، المواعيد، المنطقة الزمنية، العملة، اللغات) بتتقفل عشان اللي اشتروا تذاكر ما يتفاجئوش؛ ولو الإيفنت live واتغيّرت المدينة أو `venueSummary` بيتبعت لحاملي التذاكر إشعار «تم تحديث تفاصيل الفعالية» (`event.updated`). تغيير الاهتمامات لوحده مش بيبعت إشعار.',
    'GET /v1/admin/events/:eventId/readiness':
      'بيجاوب على «ينفع أنشر دلوقتي؟»: نفس الفحوصات اللي بتمنع النشر (مواعيد سليمة، كل نوع تذكرة ليه صلاحيات، مكان منشور، شروط وخصوصية باللغتين، مفيش جلستين في نفس القاعة في نفس الوقت). لسه مش مربوط في لوحة التحكم لوحده — الصفحة بتاخد نفس النتيجة جوه `GET /admin/events/:eventId`.',
    'GET /v1/admin/events/:eventId/rooms':
      'قائمة القاعات بس. لسه مش مربوط في لوحة التحكم؛ صفحة `/agenda/setup` بتجيب القاعات مع عدد جلساتها من `GET /admin/events/:eventId/agenda/reference`.',
    'POST /v1/admin/events/:eventId/rooms':
      'القاعة هي المكان اللي الجلسة بتتحط فيه في الأجندة، وبيتحسب عليها تعارض المواعيد. بتتنادى من `/agenda/setup` بزرار Add room، والقاعة لازم تكون تبع venue (وzone) من نفس الإيفنت. `walkingMinutesFromGate` بيستخدمها التطبيق في خريطة المكان (M-11f) عشان يقول للحاضر قد إيه مشي من البوابة.',
    'DELETE /v1/admin/events/:eventId/rooms/:id':
      'شيل قاعة اتعملت غلط. ممنوع طول ما فيه جلسات متسجلة فيها (`ROOM_IN_USE`) — لازم تنقل الجلسات الأول. لسه مش مربوط في لوحة التحكم.',
    'GET /v1/admin/events/:eventId/rooms/:id':
      'بيانات قاعة واحدة لفورم التعديل. لسه مش مربوط في لوحة التحكم.',
    'PATCH /v1/admin/events/:eventId/rooms/:id':
      'تغيير اسم القاعة أو سعتها أو الـ zone بتاعتها أو أوقات المشي من البوابات؛ الاسم الجديد بيظهر على طول في الأجندة وفي التطبيق. لسه مش مربوط في لوحة التحكم.',
    'POST /v1/admin/events/:eventId/status':
      'المكان الوحيد اللي بيغيّر حالة الإيفنت. `published` بيشغّل فحوصات الجاهزية وبيظهّر الإيفنت في التطبيق، `open` بيفتح بيع التذاكر والتسجيل (من غيره الطلبات بترجع `EVENT_NOT_OPEN`)، `closed` بيقفل البيع، و`archived` بيقفل الإيفنت للقراءة بس. الرجوع لـ draft ممنوع لو فيه تذاكر. بيتنادى من أزرار الحالة في `/events/:eventId`، وكل نقلة بتطلع نسخة جديدة وسطر audit، ومش بتبعت إشعار للحضور.',
    'GET /v1/admin/events/:eventId/tracks':
      'قائمة الـ tracks بس. لسه مش مربوط في لوحة التحكم؛ `/agenda/setup` بتجيبها مع عدد الجلسات من `GET /admin/events/:eventId/agenda/reference`.',
    'POST /v1/admin/events/:eventId/tracks':
      'الـ track هو المسار الموضوعي (مثلًا Fintech أو AI) اللي الجلسات بتتجمّع تحته، والحاضر بيفلتر بيه الأجندة في التطبيق (M-11b). بيتنادى من الخطوة التانية في wizard إنشاء الإيفنت (`/events/new`) ومن زرار Add track في `/agenda/setup`.',
    'DELETE /v1/admin/events/:eventId/tracks/:id':
      'شيل track مش مستخدم. ممنوع لو فيه جلسات عليه (`TRACK_IN_USE`). لسه مش مربوط في لوحة التحكم.',
    'GET /v1/admin/events/:eventId/tracks/:id':
      'بيانات track واحد لفورم التعديل. لسه مش مربوط في لوحة التحكم.',
    'PATCH /v1/admin/events/:eventId/tracks/:id':
      'تغيير اسم الـ track أو لونه أو ترتيبه؛ التغيير بيظهر في الـ grid وفي فلاتر التطبيق. لسه مش مربوط في لوحة التحكم.',
    'GET /v1/admin/events/:eventId/venues':
      'صفحة `/agenda/setup` محتاجة تعرف الأماكن عشان لما المنظّم يضيف قاعة يختار هي تبع أنهي venue.',
    'POST /v1/admin/events/:eventId/venues':
      'المكان الفعلي للإيفنت (فندق، مركز مؤتمرات) بعنوانه وأدواره وبواباته. لازم يبقى فيه venue واحد منشور على الأقل قبل نشر الإيفنت، وأول venue منشور هو اللي بيظهر في صفحة الإيفنت وملف التقويم. بيتنادى من الخطوة التانية في wizard `/events/new` (المكان الرئيسي)، والـ `gates` بتظهر على خريطة التطبيق (M-11f).',
    'DELETE /v1/admin/events/:eventId/venues/:id':
      'شيل venue اتضاف غلط؛ ممنوع لو لسه فيه قاعات (`VENUE_HAS_ROOMS`)، ولو اتمسح بتتمسح الـ zones بتاعته معاه. لسه مش مربوط في لوحة التحكم.',
    'GET /v1/admin/events/:eventId/venues/:id':
      'بيانات venue واحد لفورم التعديل. لسه مش مربوط في لوحة التحكم.',
    'PATCH /v1/admin/events/:eventId/venues/:id':
      'تعديل عنوان المكان أو حالته أو قائمة البوابات (القائمة بتتبدّل كلها). نشر الـ venue هنا هو اللي بيعدّي فحص «At least one venue published». لسه مش مربوط في لوحة التحكم.',
    'GET /v1/admin/events/:eventId/versions':
      'سجل نسخ الإيفنت: كل حفظ أو تغيير حالة بيطلع نسخة برقم ومين عملها. صفحة تفاصيل الإيفنت وصفحة التعديل بيعرضوه عشان المنظّم يعرف آخر نسخة منشورة ومين نشرها.',
    'GET /v1/admin/events/:eventId/zones':
      'صفحة `/agenda/setup` بتجيب الـ zones عشان المنظّم يختار القاعة الجديدة في أنهي zone (والـ zone بتحدد الدور اللي بيتعرض في التطبيق).',
    'POST /v1/admin/events/:eventId/zones':
      'الـ zone هي جزء من الـ venue (جناح أو دور) بتتجمّع فيه القاعات، والتطبيق بيعرض دور الـ zone كدور القاعة لو القاعة نفسها مالهاش دور مكتوب. لازم تكون تبع venue من نفس الإيفنت. لسه مش مربوط في لوحة التحكم.',
    'DELETE /v1/admin/events/:eventId/zones/:id':
      'شيل zone فاضية؛ ممنوع لو فيها قاعات (`ZONE_HAS_ROOMS`). لسه مش مربوط في لوحة التحكم.',
    'GET /v1/admin/events/:eventId/zones/:id':
      'بيانات zone واحدة لفورم التعديل. لسه مش مربوط في لوحة التحكم.',
    'PATCH /v1/admin/events/:eventId/zones/:id':
      'تعديل اسم الـ zone أو الدور أو الكود بتاعها. لسه مش مربوط في لوحة التحكم.',
    'GET /v1/events':
      'كتالوج الإيفنتات للجمهور: شاشة Explore (M-08a) بالبحث والفلاتر (المدينة، الاهتمام، الوقت، مجاني/مدفوع)، وصفحة الاهتمام (M-08d) بـ `interest=`. بيرجّع الإيفنتات المنشورة اللي المنصة ما خبّتهاش بس، وكل كارت فيه أرخص سعر والمقاعد الباقية؛ ولو المستخدم داخل بيعلّم الإيفنتات اللي حاجزها (`isBooked`). `meta.total` هو الرقم اللي بيظهر فوق النتايج.',
    'GET /v1/events/:eventId':
      'صفحة الإيفنت في التطبيق (M-07): كل اللي الحاضر محتاجه عشان يقرر يحجز — المواعيد والمكان والسعر والمقاعد وأول جلستين والمتحدثين والرعاة وفرص التطوع. ولو داخل، `myBooking` بتقول للتطبيق يعرض «تذكرتك» أو «كمّل الدفع» بدل زرار الحجز. الـ draft والمؤرشف والمخفي بيرجعوا 404.',
    'GET /v1/events/:eventId/calendar.ics':
      'زرار «أضف إلى التقويم» في صفحة الإيفنت (M-07): بيرجّع ملف `.ics` عادي يفتحه تقويم الموبايل ويحفظ الإيفنت بمعاده ومكانه ولينك المشاركة. ما بيعدّلش أي حاجة عندنا.',
    'GET /v1/home':
      'شاشة الـ Home (M-05) كلها في طلب واحد عشان التطبيق يفتح بسرعة: الإيفنتات الشائعة، إيفنتي الجاي والحجوزات اللي مستنية دفع، المقترح ليا مع سببه، الاهتمامات، المجتمعات وفرص التطوع، وعدّاد الإشعارات اللي على الجرس. لو المستخدم داخل، أول حاجة بيعملها إنه يربط بحسابه أي تذاكر اتبعتت على إيميله (فالتذكرة الهدية تظهر على طول)؛ ولو مالوش حجوزات بيرجع `upcoming` فاضي وده شكل M-05b.',
    'GET /v1/organizers/:orgId':
      'صفحة المنظّم (M-08e) لما الحاضر يدوس على اسم المنظّم في كارت أو صفحة إيفنت: نبذة وعلامة التوثيق وأرقام (حضور، إيفنتات، فرص تطوع) وإيفنتاته الجاية. بتبني ثقة قبل الحجز؛ والمؤسسة اللي مالهاش ولا إيفنت ظاهر بترجع 404.',
  },
};
