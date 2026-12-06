'use strict';

/**
 * Arabic "why" text for the API map (docs/api-map.html) — module: reports.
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
    about: 'ده المكان اللي المنظّم بيعرف منه الإيفنت ماشي إزاي بالأرقام: dashboard فيه المؤشرات الأساسية مقارنة بالأسبوع اللي فات، وتقارير مفصّلة (تسجيل، مبيعات، دخول، اجتماعات، أخبار، AI) كل واحد معاه تعريف كل رقم بيتحسب إزاي، وتصدير CSV. البيانات المالية بتظهر بس لصاحب صلاحية `reports.finance`، والتصدير بيخبّي الحقول الحساسة حسب الدور، وكل ملف بيتمسح بعد 24 ساعة وكل تحميل بيتسجل في الـ audit.',
    who: 'لوحة التحكم بس: Overview ← Dashboard (`/dashboard`)، Reports & Analytics (`/reports`) وصفحة التقرير (`/reports/registrations` مع `?kind=` لباقي الأنواع)، وزرار Export في Registration & Attendees (`/attendees`) و Tickets & Orders (`/orders`). القراءة محتاجة `reports.read`، والتصدير `exports.create`.',
    flow: [
      'المنظّم بيفتح الـ Dashboard ← `GET /admin/events/:eventId/dashboard` (المؤشرات، الرسوم، الجلسات الجاية، آخر الأحداث).',
      'بيروح Reports & Analytics ← `GET /admin/events/:eventId/reports` (التقارير المتاحة لدوره) و `GET /admin/events/:eventId/exports` (آخر الملفات).',
      'بيفتح تقرير ← `GET /admin/events/:eventId/reports/:kind` بالفترة اللي عايزها.',
      'بيطلب تصدير ← `POST /admin/events/:eventId/exports`؛ الملف بيتبني في الخلفية، والصفحة بتسأل عن حالته ← `GET /admin/events/:eventId/exports/:id` لحد ما يبقى `ready`.',
      'بينزّل الملف ← `GET /admin/events/:eventId/exports/:id/download` (من نفس النافذة أو بعدين من قائمة آخر الملفات). بعد 24 ساعة الملف بيتمسح ولازم يطلب تصدير جديد.',
    ],
  },
  routes: {
    'GET /v1/admin/events/:eventId/dashboard':
      'أول صفحة المنظّم بيشوفها بعد ما يختار الإيفنت: التسجيلات والمبيعات والدخول والاجتماعات مع الفرق عن الـ 7 أيام اللي قبلها، رسوم يومية، قرارات البوابة، الجلسات الجاية، وآخر اللي حصل. بيتنادى لما صفحة Dashboard تفتح. لو الدور ملوش `reports.finance` الإيراد بيرجع فاضي بعلامة إنه مخفي بدل ما الطلب كله يترفض.',
    'GET /v1/admin/events/:eventId/exports':
      'سجل ملفات التصدير اللي اتعملت للإيفنت (مين طلبها، حالتها، عدد الصفوف، الحقول المخفية، إمتى هتنتهي)، عشان المنظّم يرجع ينزّل ملف طلبه من صفحة تانية. بيتنادى لما Reports & Analytics تفتح لقائمة «آخر الملفات».',
    'POST /v1/admin/events/:eventId/exports':
      'طلب ملف CSV (تسجيلات، طلبات، scans، حضور، اجتماعات، أخبار). بيتنادى من زرار Export في صفحة التقرير، ومن Registration & Attendees و Tickets & Orders (وهناك بيتطلب بس، والملف بينزل بعدين من Reports & Analytics). بعض الأنواع محتاجة صلاحية زيادة (الطلبات محتاجة `reports.finance`)، والرفض بيتسجل في الـ audit. الملف بيتبني في الخلفية: التليفون بيتخبّى لغير صاحب المؤسسة ومرجع الدفع لغير المالية، والخلايا اللي شكلها معادلة Excel بتتعطّل، والطلب نفسه بيتسجل في الـ audit.',
    'GET /v1/admin/events/:eventId/exports/:id':
      'التصدير مش فوري، فالواجهة لازم تعرف الملف بقى جاهز ولا لسه ولا فشل. نافذة التصدير في صفحة التقرير بتنادي ده كل أقل من ثانية بعد الطلب لحد ما الحالة تبقى `ready`، وبعدها تنزّل الملف على طول.',
    'GET /v1/admin/events/:eventId/exports/:id/download':
      'التحميل الفعلي للملف، ومحتاج `exports.create` مش بس القراءة، لأن الملف فيه بيانات شخصية. بيتنادى من نافذة التصدير أول ما الملف يجهز، ومن زرار التحميل في قائمة آخر الملفات في Reports & Analytics. كل تحميل بيتسجل في الـ audit وبيزوّد عدّاد التحميلات، والملف اللي عدّى 24 ساعة بيتمسح ويرجع إنه انتهى.',
    'GET /v1/admin/events/:eventId/reports':
      'صفحة Reports & Analytics بتعرض كروت التقارير، وده بيقول أنهي تقرير متاح للدور ده وأنهي محتاج صلاحية مالية (عشان الكارت يظهر مقفول بدل ما يفتح ويترفض)، ومعاه آخر ملفات التصدير. بيتنادى أول ما الصفحة تفتح.',
    'GET /v1/admin/events/:eventId/reports/:kind':
      'التقرير المفصّل لنوع واحد على فترة: الإجماليات والأرقام اليومية، ومع كل رقم تعريفه وقاعدة منع التكرار، عشان كل الناس تفهم الرقم بنفس الطريقة. بيتنادى لما المنظّم يدوس على كارت في Reports & Analytics فيفتح `/reports/registrations` (أو بـ `?kind=` لباقي الأنواع). تقرير المشتريات محتاج `reports.finance`، والرفض بيتسجل في الـ audit.',
  },
};
