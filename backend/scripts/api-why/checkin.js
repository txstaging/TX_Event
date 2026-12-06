'use strict';

/**
 * Arabic "why" text for the API map (docs/api-map.html) — module: checkin.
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
    about: 'ده الجزء اللي بيقرر مين يدخل من البوابة. موظف البوابة بيعمل scan للـ QR من جهاز متسجل، والسيرفر هو اللي بيقرر (دخول، مكرر، منطقة غلط، تذكرة ملغية…) وبيسجل كل محاولة حتى المرفوضة. ولو النت وقع، الجهاز بيشتغل من bundle موقّع وبعدين يرفع الـ scans، والسيرفر بيعيد كل قرار ويفتح «تعارض» للمنظّم لو حاجة ما ظبطتش.',
    who: 'تطبيق الماسح (موبايل، مش في الريبو) مع موظف البوابة (`gate_staff`، صلاحية `checkin.scan`)، والـ supervisor للـ override (`checkin.override`). لوحة التحكم: Check-in ← Overview (`/check-in`)، Scan log (`/check-in/scans`)، Devices & assignment (`/check-in/devices`)، Offline sync & conflicts (`/check-in/sync`).',
    flow: [
      'المنظّم: يسجل الأجهزة ويربط كل جهاز بمنطقة أو جلسة وبموظف ← `POST /admin/events/:eventId/devices` و`PATCH /admin/events/:eventId/devices/:id`.',
      'البوابة: قبل الفتح الجهاز ياخد bundle أوفلاين موقّع ← `GET /checkins/bundle`، ويبعت heartbeat كل شوية ← `POST /checkins/devices/:id/heartbeat`.',
      'البوابة (أونلاين): كل scan ← `POST /checkins/validate`؛ أول دخول صالح هو الرسمي والتذكرة بتبقى `checked_in`.',
      'البوابة: لو القرار `duplicate` أو `wrong_zone` أو `quota_reached` وفيه سبب مقبول، الـ supervisor يعمل override ← `POST /checkins/override` (من الجهاز) أو `POST /admin/events/:eventId/scans/:id/override` (من Scan log).',
      'البوابة (أوفلاين): الجهاز يقرر من الـ bundle، ولما النت يرجع يرفع الـ scans ← `POST /checkins/sync`؛ السيرفر يعيد كل قرار ويفتح تعارض (`double_admission`، `refunded_offline`، `revoked_offline`) لو لزم.',
      'المنظّم: يتابع الدخول لايف ← `GET /admin/events/:eventId/checkin/overview` و`GET /admin/events/:eventId/checkin/scans` و`GET /admin/events/:eventId/devices`.',
      'المنظّم: يراجع دفعات الأوفلاين والتعارضات ← `GET /admin/events/:eventId/checkin/sync-batches` و`GET /admin/events/:eventId/checkin/conflicts`، ويقفل كل تعارض ← `POST /admin/events/:eventId/checkin/conflicts/:id/resolve`.',
      'بعد الإيفنت أو لو جهاز ضاع: يوقفه ← `POST /admin/events/:eventId/devices/:id/revoke`، أو يمسحه لو ما عملش ولا scan ← `DELETE /admin/events/:eventId/devices/:id`.',
    ],
  },
  routes: {
    'GET /v1/admin/events/:eventId/checkin/conflicts':
      'التعارضات اللي طلعت من الـ scans الأوفلاين: نفس التذكرة دخلت من جهازين، أو تذكرة اتلغت/اتردت فلوسها ودخلت برضه من جهاز أوفلاين. دي حاجات السيرفر ما يقدرش يحسمها لوحده فبيسيبها للمنظّم. بتتنادى في تاب Offline sync & conflicts.',
    'POST /v1/admin/events/:eventId/checkin/conflicts/:id/resolve':
      'عشان الـ supervisor يقفل تعارض بقرار (قبول، رفض، أو تجاهل) وملاحظة، والقرار بيتسجل في الـ audit. بيتنادى من نافذة Resolve conflict في تاب Offline sync. القرار بيتسجل على التعارض بس: ما بيغيرش الـ scans ولا حالة التذكرة.',
    'GET /v1/admin/events/:eventId/checkin/occupancy':
      'عدد اللي دخلوا رسمي في كل منطقة مقابل السعة المحددة في إعدادات الإيفنت، عشان يبان لو منطقة قربت تتملي. لسه مش مربوط في لوحة التحكم.',
    'GET /v1/admin/events/:eventId/checkin/overview':
      'شاشة الدخول اللايف: كام دخل من التذاكر الصالحة، كام scan اترفض وليه، الدخول في كل منطقة وجلسة، التعارضات المفتوحة، والأجهزة اللي محتاجة تدخل. بتتنادى في تاب Overview، وكمان في Scan log وDevices عشان قائمة المناطق في الفلاتر.',
    'GET /v1/admin/events/:eventId/checkin/scans':
      'سجل كل محاولة scan (المقبولة والمرفوضة) بالجهاز والمنطقة والوقت والمصدر (أونلاين أو اتعمل sync). ده اللي المنظّم بيرجعله لما حد يقول «البوابة رفضتني». بيتنادى في تاب Scan log، ومنه بيتعمل الـ override.',
    'GET /v1/admin/events/:eventId/checkin/sync-batches':
      'كل دفعة رفعها جهاز بعد ما كان أوفلاين (`SB-…`) وفيها كام دخل وكام اترفض وكام تعارض، عشان المنظّم يتأكد إن كل الأجهزة رفعت اللي عندها. بيتنادى في تاب Offline sync & conflicts.',
    'GET /v1/admin/events/:eventId/devices':
      'قائمة الأجهزة بكل جهاز مربوط بأنهي منطقة أو جلسة وأنهي موظف، والـ bundle هيخلص إمتى، وكام scan مستني يترفع، وحالته (شغال، أوفلاين، محتاج تدخل). بيتنادى في تاب Devices & assignment.',
    'POST /v1/admin/events/:eventId/devices':
      'تسجيل جهاز ماسح جديد. الجهاز ما يقدرش يعمل scan غير لما يبقى متسجل في الإيفنت ومربوط بمنطقة أو جلسة، وده اللي بيخلي السيرفر يعرف الإيفنت والمنطقة من الجهاز مش من الطلب. بيتنادى من تاب Devices & assignment.',
    'DELETE /v1/admin/events/:eventId/devices/:id':
      'لمسح جهاز اتسجل غلط وما عملش ولا scan. لو له scans ما بيتمسحش عشان السجل يفضل كامل، والحل إنه يتوقف (revoke). لسه مش مربوط في لوحة التحكم.',
    'PATCH /v1/admin/events/:eventId/devices/:id':
      'نقل جهاز لمنطقة أو جلسة تانية أو لموظف تاني يوم الإيفنت (مثلًا فتح بوابة القاعة الكبيرة). القرار بعد كده بيتحسب على المكان الجديد. بيتنادى من تاب Devices & assignment؛ الجهاز الموقوف ما ينفعش يتعدل.',
    'POST /v1/admin/events/:eventId/devices/:id/revoke':
      'لو جهاز ضاع أو اتسرق: بيوقفه فورًا وبيخلي الـ bundle بتاعه منتهي. بعدها الجهاز ما يقدرش يعمل scan ولا ياخد bundle ولا يرفع sync، فأي scans أوفلاين لسه عليه مش هتترفع. لسه مش مربوط في لوحة التحكم.',
    'POST /v1/admin/events/:eventId/scans/:id/override':
      'نفس الـ override بتاع الجهاز بس من لوحة التحكم، لما الـ supervisor يراجع scan مرفوض في Scan log ويقرر يدخّله. بيعمل scan جديد `valid_entry` مربوط بالقديم، ولازم سبب ويتسجل في الـ audit. التذاكر الملغية أو اللي اتردت فلوسها ما ينفعش أبدًا.',
    'GET /v1/checkins/bundle':
      'عشان البوابة تكمل لو النت وقع: الجهاز بياخد قائمة موقّعة ومحدودة الوقت بالتذاكر الصالحة (hash مش الـ QR نفسه) ونوع كل تذكرة وهل تسمح بدخول تاني، ويقرر منها لوحده. بيتنادى قبل فتح البوابة ولما الـ bundle يقرب يخلص، وكل مرة بيرفع رقم النسخة على الجهاز.',
    'POST /v1/checkins/devices/:id/heartbeat':
      'الجهاز بيبلّغ إنه شغال وكام scan مستني يترفع وإصدار التطبيق. من غيره لوحة التحكم ما تعرفش إن جهاز وقع أو عنده scans ما اترفعتش، فيظهر «needs attention» في Devices وOverview.',
    'POST /v1/checkins/override':
      'لما البوابة ترفض حد والموقف يستاهل استثناء (التذكرة اتطبعت تاني، المنطقة مليانة بس فيه إذن…): الـ supervisor يدخّله من الجهاز بسبب مكتوب. مسموح بس على `duplicate` و`wrong_zone` و`quota_reached`، وكل override بيتسجل في الـ audit؛ ولو ده أول دخول للتذكرة بتبقى `checked_in`.',
    'POST /v1/checkins/sync':
      'لما الجهاز يرجع أونلاين بيرفع الـ scans اللي عملها أوفلاين، والسيرفر يعيد القرار على كل واحدة بوقتها الأصلي. scan قبل إلغاء التذكرة مقبول، وبعده أو نفس التذكرة على جهازين بيفتح تعارض للمنظّم. إعادة الإرسال ما بتعملش حاجة تانية، فالجهاز يقدر يعيد المحاولة لو النت فصل.',
    'POST /v1/checkins/validate':
      'قلب البوابة: الموظف يعمل scan والسيرفر يرد بقرار ورسالة بالعربي والإنجليزي واسم مختصر (`Ahmed H.`) بس. الإيفنت والمنطقة بيتعرفوا من الجهاز، فـ QR إيفنت تاني ما يعديش. كل محاولة بتتسجل، وأول دخول صالح بيبقى الرسمي والتذكرة `checked_in`.',
  },
};
