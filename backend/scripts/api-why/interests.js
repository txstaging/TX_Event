'use strict';

/**
 * Arabic "why" text for the API map (docs/api-map.html) — module: interests.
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
    about: 'الاهتمامات (ذكاء اصطناعي، تمويل، تصميم…) قائمة واحدة على مستوى المنصة كلها، مش لكل إيفنت. الحاضر بيختار منها، والإيفنتات والمجتمعات بتترَبط بيها، فالسيستم يقدر يقترح إيفنتات في الرئيسية ويعمل صفحة لكل اهتمام فيها الإيفنتات الجاية والمجتمع المناسب. القائمة نفسها بيديرها أدمن المنصة.',
    who: 'تطبيق الحضور: M-03c (اختيار الاهتمامات في الحساب الجديد)، M-14h «اهتماماتي»، و M-08d «صفحة الاهتمام» اللي بتفتح من «استكشف حسب اهتمامك» في الرئيسية. أدمن المنصة بيدير القائمة من `/platform/interests`، ولسه مفيش صفحة ليها في لوحة التحكم.',
    flow: [
      'أدمن المنصة بيجهّز القائمة ← `POST /platform/interests`، ويعدّل أو يرتّب أو يوقف اهتمام ← `PATCH /platform/interests/:id`، ويشوف كام إيفنت ومجتمع وشخص على كل واحد ← `GET /platform/interests`.',
      'الحاضر الجديد في M-03c بيشوف القائمة ← `GET /interests`، ويختار ← `PUT /me/interests`، وبعدها `POST /me/onboarding/complete`.',
      'بعد كده يقدر يغيّر اختياره من M-14h ← `GET /me/interests` ثم `PUT /me/interests`؛ اقتراحات «مقترحة لك» في الرئيسية بتتحسب من الاختيار ده.',
      'لما يدوس على اهتمام ← `GET /interests/:key` للعدّادات والمجتمع المرتبط، والإيفنتات نفسها من `GET /events?interest=:key`.',
    ],
  },
  routes: {
    'GET /v1/interests':
      'القائمة اللي الحاضر بيختار منها في M-03c و M-14h، بالترتيب اللي أدمن المنصة حدده، ومع كل اهتمام عدد الإيفنتات الجاية والمجتمعات عشان الشخص يعرف إيه اللي فيه محتوى فعلًا. بيتنادى لما الشاشتين دول يفتحوا، وشغال من غير دخول.',
    'GET /v1/interests/:key':
      'رأس صفحة الاهتمام M-08d: الاسم والصورة، «32 فعالية قادمة»، عدد المجتمعات، والمجتمع اللي يتعرض تحت الإيفنتات (الرسمي الأول). بيتنادى لما الحاضر يدوس على اهتمام من الرئيسية أو من أي مكان، ولو داخل بيعرّفه هل الاهتمام ده من اختياراته وهل هو عضو في المجتمع. قائمة الإيفنتات نفسها بتيجي من `GET /events?interest=:key`.',
    'GET /v1/me/interests':
      'اختيارات الحاضر الحالية عشان شاشة M-14h تفتح والاهتمامات المختارة متعلّمة. الاهتمام اللي أدمن المنصة وقفه مش بيظهر هنا حتى لو كان مختاره.',
    'PUT /v1/me/interests':
      'بيحفظ الاختيار كله مرة واحدة (مش إضافة وحذف لكل اهتمام): في آخر M-03c قبل `POST /me/onboarding/complete`، ولما يدوس «حفظ» في M-14h. الحد الأدنى (3) نصيحة للتطبيق بس. بعد الحفظ اقتراحات الرئيسية بتتحسب على الاختيار الجديد، وبيطلع `user.interests_changed`.',
    'GET /v1/platform/interests':
      'محرّر القائمة عند أدمن المنصة: كل الاهتمامات حتى الموقوفة، بالاسم باللغتين، ومع كل واحد كام إيفنت ومجتمع وشخص مرتبطين بيه، عشان يقرر يوقف إيه أو يرتّب إزاي. لسه مش مربوط في لوحة التحكم.',
    'POST /v1/platform/interests':
      'إضافة اهتمام جديد للمنصة بمفتاح ثابت (`key`) بيستخدمه التطبيق في الروابط زي `GET /interests/:key`، فلازم يكون مش مستخدم قبل كده. بيظهر للحضور على طول لو مفعّل، والعملية بتتسجل في الـ audit. لسه مش مربوط في لوحة التحكم.',
    'DELETE /v1/platform/interests/:id':
      'مسح نهائي: الاهتمام بيختفي ومعاه ربطه بكل الناس والإيفنتات والمجتمعات، ومفيش رجوع. عشان كده الأحسن `PATCH` بـ `active: false`. بيتسجل في الـ audit. لسه مش مربوط في لوحة التحكم.',
    'PATCH /v1/platform/interests/:id':
      'تعديل الاسم أو الأيقونة أو الصورة أو الترتيب، أو إيقاف الاهتمام (`active: false`): بيختفي من التطبيق بس الربط بيفضل، فلو رجع يتفعّل الناس بيلاقوه في اختياراتهم تاني. كل تعديل بيتسجل في الـ audit بقبل وبعد. لسه مش مربوط في لوحة التحكم.',
  },
};
