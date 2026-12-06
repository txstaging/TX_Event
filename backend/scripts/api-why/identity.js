'use strict';

/**
 * Arabic "why" text for the API map (docs/api-map.html) — module: identity.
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
    about: 'ده الجزء اللي بيحدد مين بيشتغل على إيه. أدمن المنصة بيعمل المؤسسات (كل مؤسسة بصاحبها)، وبيقدر يخفي أو يمسح أي إيفنت على المنصة. صاحب المؤسسة بيظبط بيانات مؤسسته وبروفايلها العام، وبيعمل حسابات فريقه ويدّي كل واحد دور على إيفنت معيّن (مدير، حسابات، بوابة) وصلاحيات إضافية زي `supervisor`. مفيش تسجيل ذاتي للموظفين: كل حساب موظف بيبدأ من هنا بدعوة على الإيميل.',
    who: 'أدمن المنصة من لوحة التحكم: Platform ← Organizations (`/platform/organizations`) و Platform ← All events (`/platform/events`). المنظّم من Roles & Audit ← Team (`/team`) و Roles (`/roles`)، ومن Settings (`/settings`)؛ وقائمة الفريق بتتقري كمان في Check-in ← Devices (`/check-in/devices`) لاختيار موظف البوابة، وفي صفحة تفاصيل الإيفنت وتعديله (`/events/:eventId`). محتاج `team.read` للقراءة و `team.write` للتعديل، والصلاحيات الإضافية يدّيها صاحب المؤسسة بس.',
    flow: [
      'أدمن المنصة بيعمل مؤسسة وصاحبها ← `POST /platform/organizations`، فيروح للصاحب إيميل دعوة يحط منه باسورد (`/login/first`).',
      'صاحب المؤسسة بيظبط بيانات المؤسسة والقيم الافتراضية للإيفنتات الجديدة وبروفايلها اللي بيظهر في التطبيق ← `GET /organizations/:orgId` ثم `PATCH /organizations/:orgId`.',
      'بيضيف فريقه على إيفنت ← `POST /admin/events/:eventId/team` (حساب جديد بدعوة، أو دور جديد لحد موجود في المؤسسة)، ويشوفهم ← `GET /admin/events/:eventId/team`.',
      'بيغيّر دور حد أو يدّيله/يشيل منه صلاحية إضافية ← `PATCH /admin/events/:eventId/team/:userId`، أو يشيله من الإيفنت ← `DELETE …/team/:userId`. ولو محتاج يفهم كل دور يقدر يعمل إيه ← `GET /admin/events/:eventId/roles/matrix`.',
      'لو حد من الفريق لازم يتوقف فورًا على كل إيفنتات المؤسسة ← `POST /organizations/:orgId/users/:userId/disable` (والرجوع بـ `enable`).',
      'أدمن المنصة بيراقب كل الإيفنتات ← `GET /platform/events`، ويخفي إيفنت عن الحضور ← `POST /platform/events/:eventId/hide` (والرجوع بـ `show`)، أو يمسحه ← `DELETE /platform/events/:eventId`، ويوقف مؤسسة كاملة أو يدّيها علامة «موثّقة» ← `PATCH /platform/organizations/:orgId`.',
    ],
  },
  routes: {
    'GET /v1/admin/events/:eventId/roles/matrix':
      'جدول للقراءة بس بيوضح كل دور (`owner`، `event_manager`، `finance`، `gate_staff`…) يقدر يعمل إيه، والصلاحيات الإضافية اللي ممكن تتدّي، عشان صاحب المؤسسة يختار الدور الصح قبل ما يضيف حد. بيتنادى لما صفحة Roles & Audit ← Roles (`/roles`) تفتح، والجدول جاي من نفس الملف اللي السيرفر بيطبّق منه الصلاحيات، فمش ممكن يختلف عن الحقيقة.',
    'GET /v1/admin/events/:eventId/team':
      'مين شغال على الإيفنت ده وبأي دور وصلاحيات، وآخر مرة كان نشط، وهل عنده أدوار على إيفنتات تانية. بيتنادى أساسًا من صفحة Team (`/team`)، وكمان من Check-in ← Devices عشان قائمة موظفي البوابة اللي ينفع يتربطوا بجهاز، ومن صفحة تفاصيل الإيفنت عشان يعرض الفريق. صاحب المؤسسة بيظهر هنا على كل الإيفنتات لأن دوره على المؤسسة كلها.',
    'POST /v1/admin/events/:eventId/team':
      'الطريقة الوحيدة اللي حساب موظف بيتعمل بيها (مفيش تسجيل ذاتي). بيتنادى من زرار إضافة عضو في صفحة Team: لو الإيميل جديد بيتعمل حساب بحالة «مدعو» ويتبعت له لينك دعوة صالح 72 ساعة يحط منه الباسورد، ولو الشخص موجود في نفس المؤسسة بيتضاف له الدور على الإيفنت ده بس. الإيميل اللي تبع مؤسسة تانية أو حساب حاضر بيترفض، والعملية بتتسجل في الـ audit.',
    'DELETE /v1/admin/events/:eventId/team/:userId':
      'يشيل الشخص من الإيفنت ده بكل أدواره عليه، من غير ما يمسح حسابه أو يلمس أدواره على إيفنتات تانية. بيتنادى من صفحة Team لما المنظّم يشيل عضو، ومحدش يقدر يشيل نفسه. بيتسجل في الـ audit بالأدوار اللي كانت معاه.',
    'PATCH /v1/admin/events/:eventId/team/:userId':
      'لتغيير دور عضو على الإيفنت، أو منحه/سحب صلاحية إضافية زي `supervisor` (override على البوابة) أو `emergency_publishing` (نشر تحذير عاجل). بيتنادى من صفحة Team من تغيير الدور ومن زرار منح الـ supervisor، والتأثير فوري على الطلب الجاي للشخص ده. كل منح أو سحب بيتسجل في الـ audit بقبل وبعد، ومحدش يقدر يغيّر صلاحياته هو.',
    'GET /v1/organizations/:orgId':
      'بيانات المؤسسة زي ما هي متخزنة: الاسم، القيم الافتراضية اللي بتتنسخ لأي إيفنت جديد (اللغة، المنطقة الزمنية، العملة، البراند)، والبروفايل العام اللي بيظهر للحضور في M-08e. بيتنادى لما صفحة Settings (`/settings`) تفتح. أي حد مش صاحب المؤسسة بياخد 404 كأنها مش موجودة.',
    'PATCH /v1/organizations/:orgId':
      'بيتنادى لما صاحب المؤسسة يحفظ صفحة Settings. القيم الافتراضية بتأثر على الإيفنتات اللي هتتعمل بعد كده بس، وبيانات البروفايل العام (نبذة، لوجو، مدينة، سنة التأسيس) بتظهر على طول في صفحة المنظّم في التطبيق. علامة «موثّقة» مش بتتغيّر من هنا؛ دي لأدمن المنصة بس. التعديل بيتسجل في الـ audit.',
    'POST /v1/organizations/:orgId/users/:userId/disable':
      'لما موظف يمشي أو حسابه يتسرق: صاحب المؤسسة بيوقف الحساب على كل إيفنتات المؤسسة مرة واحدة، وكل الـ sessions بتاعته بتتقفل فورًا، وأي محاولة دخول بعد كده بتوديه على `/login/disabled`. محدش يقدر يوقف نفسه، وحساب صاحب مؤسسة يوقفه أدمن المنصة بس. لسه مش مربوط في لوحة التحكم.',
    'POST /v1/organizations/:orgId/users/:userId/enable':
      'يرجّع حساب موظف كان متوقف، فيقدر يدخل تاني بنفس الباسورد وبنفس الأدوار اللي كانت معاه (الإيقاف مش بيمسح الأدوار). بيتسجل في الـ audit. لسه مش مربوط في لوحة التحكم.',
    'GET /v1/platform/events':
      'أدمن المنصة محتاج يشوف كل الإيفنتات على المنصة من كل المؤسسات، بفلاتر بالمؤسسة والحالة وهل مخفي ولا لأ، عشان يراقب المحتوى ويتصرف. بيتنادى من Platform ← All events، وكمان من صفحة Organizations عشان تعرض إجمالي عدد الإيفنتات على المنصة.',
    'DELETE /v1/platform/events/:eventId':
      'لإيفنت لازم يختفي من المنصة خالص (مخالف أو مكرر أو اتعمل بالغلط): بيتمسح soft delete فيختفي عند الحضور وعند المنظّم كمان، والبيانات بتفضل في الداتابيز. بيتنادى من زرار المسح في Platform ← All events، وبيتسجل في الـ audit.',
    'POST /v1/platform/events/:eventId/hide':
      'إجراء أخف من المسح: الإيفنت بيختفي من التطبيق عند الحضور (الكتالوج والعدّادات وشاشة الظهور)، بس المؤسسة بتفضل شايفاه ومحتفظة بكل بياناته وتقدر تديره. بيتنادى من Platform ← All events لما الأدمن يخفي إيفنت، وبيتسجل في الـ audit.',
    'POST /v1/platform/events/:eventId/show':
      'يرجّع إيفنت كان مخفي من أدمن المنصة فيظهر للحضور تاني زي ما كان. بيتنادى من نفس زرار الإظهار/الإخفاء في Platform ← All events، وبيتسجل في الـ audit.',
    'GET /v1/platform/organizations':
      'قائمة كل المؤسسات على المنصة مع صاحب كل واحدة وعدد إيفنتاتها وفريقها، عشان أدمن المنصة يتابع مين شغال ويوقف أو يوثّق. بيتنادى من Platform ← Organizations (أول صفحة الأدمن بيتحوّل عليها بعد الدخول)، وكمان من All events لفلتر المؤسسة.',
    'POST /v1/platform/organizations':
      'نقطة بداية أي منظّم على المنصة: أدمن المنصة بيعمل المؤسسة وحساب صاحبها مع بعض من Platform ← Organizations، وبيتبعت للصاحب إيميل دعوة يحط منه الباسورد. بعد كده الصاحب هو اللي بيعمل إيفنتاته وحسابات فريقه. لو الإيميل عليه حساب قبل كده بيترفض، والعملية بتتسجل في الـ audit.',
    'PATCH /v1/platform/organizations/:orgId':
      'تعديلات أدمن المنصة على مؤسسة: تغيير الاسم، إيقافها أو تشغيلها، وعلامة «جهة منظّمة موثّقة» اللي بتظهر في التطبيق (المكان الوحيد اللي بيغيّرها). الإيقاف بيخرّج كل موظفي المؤسسة فورًا وبيشيل بروفايلها العام من التطبيق. بيتنادى من Platform ← Organizations، وكل تغيير بيتسجل في الـ audit.',
  },
};
