'use strict';

/**
 * Arabic "why" text for the API map (docs/api-map.html) — module: volunteering.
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
    about: 'التطوع بيخلّي المنظّم يطلب متطوعين لإيفنت: «فرصة» ليها شيفت وآخر ميعاد للتقديم، وجواها أدوار لكل دور عدد أماكن. الناس بتقدّم من الأبلكيشن، والمنظّم بيقبل أو يرفض (`submitted → under_review → accepted | rejected | cancelled`)، والمكان في الدور بيتحجز بالقبول بس مش بالتقديم. اللي بيتقبل بياخد بطاقة متطوع موقّعة (QR) بدل تذكرة، وبيدخل جروب الإيفنت في المجتمع ويقدر يفتح الـ Event Space، وكل قرار بيوصل لصاحبه بإيميل وإشعار ويتسجل في الـ audit.',
    who: 'المتطوع من الأبلكيشن: قائمة «فرص تطوع» (من كارت الرئيسية M-05 وبروفايل المنظّم M-08e)، تفاصيل الفرصة M-17a، فورم التقديم M-17b، حالة الطلب M-17c، بطاقة المتطوع M-17d، و«لم يتم قبولك» M-17e، وكارت الطلب في «فعالياتي» M-08b/c (ومتاح offline في M-15b). التصفح من غير login، والتقديم ومتابعة الطلبات محتاجين حساب. المنظّم له endpoints `/admin/events/:eventId/volunteer-*` بصلاحيات `volunteers.read` و`volunteers.manage`، بس لسه مفيش صفحة تطوع في لوحة التحكم، فكلها مش مربوطة. سكانر البوابة لسه ما بيقراش بطاقة المتطوع.',
    flow: [
      'المنظّم: ينشئ فرصة بأدوارها وأماكن كل دور ← `POST /admin/events/:eventId/volunteer-opportunities` (تبدأ `draft`)، ويعدّلها لو احتاج ← `PATCH /admin/events/:eventId/volunteer-opportunities/:id`.',
      'المنظّم: يفتح التقديم ← `POST /admin/events/:eventId/volunteer-opportunities/:id/open`، ومن هنا الفرصة بتظهر للناس.',
      'المتطوع: يتصفح الفرص المفتوحة ← `GET /volunteer-opportunities` ويفتح واحدة ← `GET /volunteer-opportunities/:id` (M-17a).',
      'المتطوع: يختار دور ويوافق على المشاركة ببياناته ويقدّم ← `POST /volunteer-opportunities/:id/applications` (M-17b)، والطلب يبدأ `submitted`.',
      'المنظّم: يشوف الطلبات ← `GET /admin/events/:eventId/volunteer-applications` (وطلب واحد ← `GET /admin/events/:eventId/volunteer-applications/:id`)، ويعلّم اللي بيراجعه ← `POST /admin/events/:eventId/volunteer-applications/:id/review`.',
      'المنظّم: يقبل ← `POST /admin/events/:eventId/volunteer-applications/:id/accept` (بياخد مكان في الدور ويطلع كود البطاقة) أو يرفض بسبب ← `POST /admin/events/:eventId/volunteer-applications/:id/reject`؛ المتطوع بيجيله إيميل وإشعار.',
      'المتطوع: يتابع ← `GET /me/volunteer-applications` (كارت «فعالياتي») و`GET /me/volunteer-applications/:id` (الـ timeline، والبطاقة M-17d أو سبب الرفض M-17e)، ويقدر يلغي ← `DELETE /me/volunteer-applications/:id`.',
      'المنظّم: لما الأماكن تكفي يقفل التقديم ← `POST /admin/events/:eventId/volunteer-opportunities/:id/close` (الطلبات الموجودة لسه تتراجع)؛ وفرصة محدش قدّم عليها تتمسح ← `DELETE /admin/events/:eventId/volunteer-opportunities/:id`.',
    ],
  },
  routes: {
    'GET /v1/admin/events/:eventId/volunteer-applications':
      'شاشة مراجعة الطلبات عند المنظّم: كل طلبات الإيفنت بفلتر الفرصة والدور والحالة وبحث بالاسم أو الإيميل أو الموبايل، ومع كل طلب الأزرار المسموحة دلوقتي (`allowedActions`). بيانات التواصل كاملة لأن المتقدّم وافق يشاركها مع المنظّم. لسه مش مربوط في لوحة التحكم.',
    'GET /v1/admin/events/:eventId/volunteer-applications/:id':
      'طلب واحد بكل تفاصيله (الدافع، مين راجع وإمتى، القرار، كود البطاقة) عشان المنظّم يقرر أو يرجع للطلب بعد القرار. لسه مش مربوط في لوحة التحكم.',
    'POST /v1/admin/events/:eventId/volunteer-applications/:id/accept':
      'قبول متطوع، وهي الخطوة الوحيدة اللي بتاخد مكان في الدور (ويقدر المنظّم ينقله لدور تاني في نفس الفرصة ساعة القبول). المكان بيتحجز تحت lock فلو اتنين قبلوا آخر مكان في نفس اللحظة واحد بس بينجح، وبيطلع كود بطاقة المتطوع. بعد الحفظ: إيميل وإشعار في الـ inbox للمتطوع، وبينضم لجروب الإيفنت في المجتمع بصفة متطوع؛ لسه مش مربوط في لوحة التحكم.',
    'POST /v1/admin/events/:eventId/volunteer-applications/:id/reject':
      'رفض طلب لسه مستني قرار، بسبب من قائمة ثابتة (الأماكن خلصت / مش مناسب / سبب تاني) ورسالة اختيارية من المنظّم بتوصل للمتقدّم زي ما هي. الرفض نهائي، والمتقدّم بيجيله إيميل وإشعار وبيشوف السبب في M-17e. لسه مش مربوط في لوحة التحكم.',
    'POST /v1/admin/events/:eventId/volunteer-applications/:id/review':
      'بيقول للمتقدّم إن طلبه اتشاف: الحالة بتبقى `under_review` وخطوة «قيد المراجعة» في الـ timeline بتاعة M-17c بتاخد تاريخ. خطوة اختيارية — المنظّم يقدر يقبل أو يرفض من `submitted` على طول. لسه مش مربوط في لوحة التحكم.',
    'GET /v1/admin/events/:eventId/volunteer-opportunities':
      'قائمة فرص الإيفنت عند المنظّم بكل حالاتها، ومع كل فرصة الأماكن الفاضية في كل دور وعدد الطلبات في كل حالة، عشان يعرف فين محتاج متطوعين وفين فيه طلبات مستنية. لسه مش مربوط في لوحة التحكم.',
    'POST /v1/admin/events/:eventId/volunteer-opportunities':
      'إنشاء فرصة تطوع بأدوارها في call واحد: الشيفت، آخر ميعاد للتقديم، المزايا، والبوابة وميعاد الحضور اللي بيتطبعوا على بطاقة المتطوع. بتبدأ `draft` ومحدش بيشوفها لحد `open`، وبتتسجل في الـ audit. لسه مش مربوط في لوحة التحكم.',
    'DELETE /v1/admin/events/:eventId/volunteer-opportunities/:id':
      'مسح فرصة اتعملت غلط قبل ما حد يقدّم عليها. أول ما يبقى فيه طلب المسح بيترفض والحل `close`، عشان تاريخ الطلبات ما يضيعش. لسه مش مربوط في لوحة التحكم.',
    'GET /v1/admin/events/:eventId/volunteer-opportunities/:id':
      'فرصة واحدة بالنصوص الخام (عربي وإنجليزي) وأدوارها وأرقامها، عشان فورم التعديل يتملي. لسه مش مربوط في لوحة التحكم.',
    'PATCH /v1/admin/events/:eventId/volunteer-opportunities/:id':
      'تعديل الفرصة وأدوارها: قائمة الأدوار اللي بتتبعت هي القائمة الكاملة (اللي بـ id يتعدل، الجديد يتعمل، والناقص يتمسح). ما ينفعش تقلّل أماكن دور عن اللي اتقبلوا فيه فعلًا ولا تمسح دور حد قدّم عليه، ولو أي حاجة فشلت مفيش حاجة بتتحفظ. لسه مش مربوط في لوحة التحكم.',
    'POST /v1/admin/events/:eventId/volunteer-opportunities/:id/close':
      'وقف استقبال طلبات جديدة لما الأماكن تكفي أو الوقت يقرب، من غير ما الفرصة تختفي من عند المنظّم. الطلبات الموجودة لسه تتراجع وتتقبل وتترفض، والفرصة ممكن تتفتح تاني بـ `open`. لسه مش مربوط في لوحة التحكم.',
    'POST /v1/admin/events/:eventId/volunteer-opportunities/:id/open':
      'نشر الفرصة للناس (من `draft` أو `closed`): من اللحظة دي بتظهر في قوائم الأبلكيشن ويتقدّم عليها. لازم آخر ميعاد للتقديم يكون في المستقبل ويبقى فيه دور واحد على الأقل. لسه مش مربوط في لوحة التحكم.',
    'GET /v1/me/volunteer-applications':
      'طلبات التطوع بتاعتي ككروت جنب الحجوزات في «فعالياتي» (M-08b/c)، وبتتخزن عشان تتشاف offline (M-15b). الكارت بيقول الحالة، وفيه بطاقة ولا لأ (`hasPass`)، وينفع يتلغي ولا لأ. بيتنادى لما «فعالياتي» أو M-17c تفتح.',
    'DELETE /v1/me/volunteer-applications/:id':
      'المتطوع اعتذر: ينفع قبل القرار أو حتى بعد القبول. لو كان مقبول مكانه في الدور بيرجع فاضي لغيره، وكود البطاقة بيتمسح فالبطاقة ما بقتش صالحة، وبيخرج من جروب الإيفنت لو مالوش تذكرة تانية. بيتنادى من زرار الإلغاء في M-17c.',
    'GET /v1/me/volunteer-applications/:id':
      'الشاشة الواحدة اللي بتغطي M-17c وM-17d وM-17e: الـ timeline (اتبعت ← قيد المراجعة ← القرار)، وملخّص الشيفت والدور، وبعد القبول بطاقة المتطوع بالـ QR الموقّع (ثابت، فالأبلكيشن يخزّنه للعرض offline)، وبعد الرفض جملة السبب ورسالة المنظّم. بيتنادى لما المتطوع يفتح طلبه أو يدوس على الإشعار.',
    'GET /v1/volunteer-opportunities':
      'قائمة «فرص تطوع» المفتوحة بس على إيفنتات ظاهرة للناس، الأقرب في آخر ميعاد للتقديم الأول، بفلتر المدينة أو المنظّم أو الإيفنت. مفتوحة من غير login، ولو المستخدم داخل بيعرف إذا كان قدّم قبل كده (`myApplication`). الكروت اللي جوه الرئيسية وبروفايل المنظّم والإيفنت جاية من نفس المنطق لكن جوه calls الشاشات دي.',
    'GET /v1/volunteer-opportunities/:id':
      'شاشة تفاصيل الفرصة M-17a: الأدوار والأماكن الفاضية والمزايا وآخر ميعاد، و`canApply` بيحدد زرار التقديم يتفتح ولا لأ. بيرجع الفرص المقفولة كمان (بـ `canApply: false`) عشان اللي فاتح لينك قديم يشوف إن التقديم اتقفل بدل 404، والمسودات لأ.',
    'POST /v1/volunteer-opportunities/:id/applications':
      'التقديم من فورم M-17b: المتطوع بيختار دور ويكتب الموبايل والدافع، ولازم يوافق صراحة على قواعد التطوع ومشاركة اسمه وموبايله مع المنظّم. طلب واحد بس للشخص في كل فرصة (إلا لو اللي قبله اتلغى)، والتقديم ما بيحجزش مكان — الحجز بالقبول. الطلب بيبدأ `submitted` والأبلكيشن بيروح على شاشة الحالة M-17c.',
  },
};
