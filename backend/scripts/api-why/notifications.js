'use strict';

/**
 * Arabic "why" text for the API map (docs/api-map.html) — module: notifications.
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
    about: 'ده الجزء اللي بيوصّل الكلام للحضور. المنظّم بيكتب رسالة لحاملي التذاكر (كلهم أو أنواع تذاكر معيّنة)، والسيستم بيشيل اللي ما وافقوش على الرسائل التسويقية والمكرر قبل ما يبعت، ويبعت عبر طابور بإعادة محاولة ويسجّل حالة كل مستلم. وجنب رسايل المنظّم فيه رسايل بيعملها السيستم لوحده (تذكرة اتصدرت، جلسة اتغيرت، تذكير دفع، رد في مجتمع…) وكلها بتتجمع في صندوق إشعارات واحد في التطبيق.',
    who: 'لوحة التحكم: Engagement & AI ← Notifications — قائمة الرسائل (`/notifications`)، كتابة رسالة (`/notifications/new`)، وحالة التوصيل (`/notifications/:notificationId`). الإرسال محتاج `notifications.send` والقراءة `notifications.read`. تطبيق الحضور: شاشة الإشعارات M-16a/b، وعدّاد الجرس في الـ Home جاي من نفس الصندوق عن طريق `GET /home`. «Push» حاليًا معناه الصندوق جوه التطبيق — مفيش FCM/APNs متوصّل.',
    flow: [
      'المنظّم: بيفتح Compose ويختار الجمهور والقنوات، والصفحة بتعدّ المستلمين بعد فلتر الموافقة والتكرار ← `POST /admin/events/:eventId/notifications/preview-recipients`.',
      'المنظّم: بيحفظ الرسالة draft ← `POST /admin/events/:eventId/notifications` (ولو محاولة إرسال قبلها فشلت، نفس الـ draft بيتعدّل ← `PATCH /admin/events/:eventId/notifications/:id`).',
      'المنظّم: يا يبعت دلوقتي ← `POST /admin/events/:eventId/notifications/:id/send`، يا يحدد معاد ← `POST /admin/events/:eventId/notifications/:id/schedule` والـ job `notifications.dispatch` بيبعتها في وقتها. قبل الإرسال ممكن يلغيها ← `POST /admin/events/:eventId/notifications/:id/cancel`.',
      'المنظّم: بيتابع ← `GET /admin/events/:eventId/notifications` (القائمة بنسبة التوصيل) و`GET /admin/events/:eventId/notifications/:id` (كام وصل، كام فشل، كام اتشال وليه).',
      'السيستم: listeners في نفس الموديول بيعملوا رسايل system لوحدهم (تذكرة اتصدرت، تغيير جلسة، تحديث بيانات الإيفنت، خبر عاجل، اجتماع) وعناصر شخصية في الصندوق (تذكير دفع، إلغاء طلب، قرار تطوع، رد في مجتمع، تذكير قبل الجلسة بـ 15 دقيقة) — مش من الـ API.',
      'الحاضر: بيفتح الإشعارات ← `GET /me/notifications` مع الشرايح وعدّاداتها ← `GET /me/notifications/categories`.',
      'الحاضر: بيدوس على إشعار ← `POST /me/notifications/:id/read` والتطبيق يفتح الـ `action` بتاعه، أو «تحديد الكل كمقروء» ← `POST /me/notifications/read-all`.',
    ],
  },
  routes: {
    'GET /v1/admin/events/:eventId/notifications':
      'صفحة Notifications (`/notifications`): كل الرسايل اللي اتبعتت أو مستنية، بتاعة المنظّم واللي السيستم عملها لوحده، بحالتها ونسبة التوصيل. المنظّم بيرجعلها عشان يعرف رسالة امبارح وصلت لكام واحد، وبيفلتر بالحالة أو القناة أو التاريخ.',
    'POST /v1/admin/events/:eventId/notifications':
      'أول خطوة في أي رسالة: بتتحفظ draft بالعنوان والنص باللغتين والجمهور والقنوات. صفحة Compose (`/notifications/new`) بتناديه مع أي زرار (Save draft أو Send أو Schedule) وبعدين تكمّل بـ `send` أو `schedule`. الرسالة العادية بتتعامل كتسويقية وما بتوصلش إلا للي موافقين على التسويق، إلا لو المنظّم علّمها `operational`.',
    'GET /v1/admin/events/:eventId/notifications/:id':
      'صفحة حالة التوصيل (`/notifications/:notificationId`): لكل قناة كام وصل، كام لسه في الطابور، كام فشل، وكام اتشال وليه (مفيش موافقة، الشخص قافل الإشعارات، مفيش push token). بيرد على سؤال «ليه فلان ما وصلوش؟» من غير ما حد يدوّر في اللوجز. الـ `send` نفسه بيرجّع نفس الشكل ده.',
    'PATCH /v1/admin/events/:eventId/notifications/:id':
      'تعديل رسالة لسه draft. صفحة Compose بتستخدمه لما محاولة إرسال أو جدولة تفشل (مثلًا نص عربي ناقص): المرة الجاية بتعدّل نفس الـ draft بدل ما تعمل واحد جديد. بعد الجدولة أو الإرسال الرسالة بتتقفل (`MESSAGE_LOCKED`).',
    'POST /v1/admin/events/:eventId/notifications/:id/cancel':
      'وقف رسالة قبل ما تتبعت (draft أو متجدولة)، مثلًا لو المعاد اتغيّر أو فيها غلطة. بعد ما الإرسال يبدأ مش بيتلغي. بيتنادى من صفحة حالة التوصيل وبيتسجل في الـ audit.',
    'GET /v1/admin/events/:eventId/notifications/:id/deliveries':
      'سطر لكل مستلم وقناة: الحالة وعدد المحاولات وآخر خطأ وإمتى المحاولة الجاية — للتحقيق في شكوى شخص معيّن. لسه مش مربوط في لوحة التحكم.',
    'POST /v1/admin/events/:eventId/notifications/:id/schedule':
      'جدولة الرسالة لوقت بعدين (مثلًا تذكير صباح يوم الإيفنت). بيتأكد إن العنوان والنص موجودين بلغات الإيفنت قبل ما يقبل، والرسالة بتبقى `scheduled` والـ job `notifications.dispatch` بيبعتها لما الوقت ييجي. ينفع يتنادى تاني على رسالة متجدولة لتغيير المعاد. بيتنادى من Compose لما المنظّم يختار Schedule.',
    'POST /v1/admin/events/:eventId/notifications/:id/send':
      'إرسال دلوقتي: بيحدد المستلمين وقتها (حاملي التذاكر الفعّالة بعد الفلاتر)، ويعمل سطر توصيل لكل شخص وقناة من غير تكرار، ويبعت أول دفعة جوه الطلب نفسه؛ والفاشل بيتعاد من الـ job لحد 3 محاولات. بيتنادى من Compose (Send now) أو من صفحة التوصيل لرسالة draft، وبيتسجل في الـ audit.',
    'POST /v1/admin/events/:eventId/notifications/preview-recipients':
      'بيقول للمنظّم «الرسالة دي هتوصل لكام واحد» قبل ما يبعت: كام تذكرة طابقت، كام اتشال لأنه مكرر أو من غير موافقة، وكام هيوصله على كل قناة. صفحة Compose بتناديه كل ما الجمهور أو القنوات يتغيروا. ما بيعدّلش حاجة.',
    'POST /v1/admin/events/:eventId/notifications/validate':
      'لوحة التحقق في Compose («1 error · Arabic title missing»): بيفحص إن العنوان والنص موجودين بكل لغات الإيفنت وإن فيه قناة واحدة على الأقل، من غير ما يحفظ حاجة. لسه مش مربوط في لوحة التحكم — الصفحة بتفحص محليًا، والـ draft نفسه بيرجع معاه نفس الـ `validation`.',
    'GET /v1/me/notifications':
      'صندوق الإشعارات في التطبيق (M-16a/b): رسايل المنظّم والسيستم والإشعارات الشخصية في قائمة واحدة، الأحدث فوق، بلغة القارئ. كل عنصر معاه `action` (ادفع الطلب، افتح التذكرة، افتح الجلسة…) عشان الدوسة توديه على الشاشة الصح، والفلتر بالـ `category` هو الشرايح اللي فوق.',
    'POST /v1/me/notifications/:id/read':
      'لما الحاضر يدوس على إشعار، التطبيق بيعلّمه مقروء عشان النقطة والعدّاد يقلّوا. لو الرسالة وصلته على أكتر من قناة كلها بتتعلّم مقروءة مرة واحدة.',
    'GET /v1/me/notifications/categories':
      'الشرايح اللي فوق الصندوق (الكل · الفعاليات · المجتمع · التطوع) وعدد غير المقروء على كل واحدة. إشعارات الحجز والدفع بتتعرض تحت «الفعاليات»، فمفيش شريحة حجوزات لوحدها.',
    'POST /v1/me/notifications/read-all':
      'زرار «تحديد الكل كمقروء» في شاشة الإشعارات؛ ممكن يتحدد بشريحة واحدة بـ `?category=`. بيرجّع عدد اللي اتعلّم والعدّاد الجديد عشان الجرس يتحدّث من غير طلب تاني.',
  },
};
