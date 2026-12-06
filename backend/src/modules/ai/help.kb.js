'use strict';

/**
 * Curated knowledge base of the app-help Copilot (M-13e «المساعد · مساعدة في التطبيق والحجز والتذاكر»).
 * This is DATA: the rules of the app as the product defines them, in both languages. The help Copilot answers only
 * from these entries (plus the help-centre FAQ when that table exists) — it never improvises a policy.
 *
 *   key       stable id (also the chip id when `chip` is set)
 *   chip      label of the suggested-question chip, when the entry is one of the chips on the screen
 *   match     patterns over the NORMALISED question (text.js: أ/إ/آ → ا, ة → ه, ى → ي, lower-case)
 *   answer    one short paragraph
 *   steps     what to do, in order
 *   notes     rules worth knowing
 *   actions   buttons: open_my_tickets | open_order | open_privacy_settings | open_notifications_settings | contact_support
 *
 * To change a rule, edit the entry here; to add a topic, add an entry (and a chip label if it should be suggested).
 */
const ACTION_LABELS = {
  open_my_tickets: { ar: 'افتح فعالياتي', en: 'Open my tickets' },
  open_order: { ar: 'افتح تفاصيل الحجز', en: 'Open order details' },
  open_privacy_settings: { ar: 'افتح إعدادات الخصوصية', en: 'Open privacy settings' },
  open_notifications_settings: { ar: 'افتح إعدادات الإشعارات', en: 'Open notification settings' },
  contact_support: { ar: 'تواصل مع الدعم', en: 'Contact support' },
};

const ENTRIES = [
  {
    key: 'ticket_not_received',
    chip: { ar: 'لم تصلني التذكرة', en: 'I did not receive my ticket' },
    match: [/(لم|ما|مش|لا)\s*(تصلني|تصل|وصلتني|وصلت|توصلني|استلم|اجد|الاقي).*تذكر/, /تذكر\S*\s.*(لم تصل|ما وصلت|مفقود|ضاعت)/, /اين تذكرتي|وين تذكرتي/, /(did ?n[o']?t|have ?n[o']?t|never|not) (get|got|receive|received|find).*ticket/, /ticket.*(not|never|did ?n[o']?t|has ?n[o']?t) (arrive|arrived|come|received|show)/, /(where is|missing|lost|can'?t find) (my |the )?ticket/],
    answer: {
      ar: 'تُرسل كل تذكرة إلى بريد حاملها الذي أدخله صاحب الحجز، وتظهر في «تذاكري» عند الدخول بحساب بهذا البريد نفسه.',
      en: 'Each ticket is sent to the holder\'s own e-mail as entered by the buyer, and appears under "My tickets" when you sign in with an account that uses that same e-mail.',
    },
    steps: {
      ar: ['تأكد من البريد الذي أُرسلت إليه التذكرة، وراجع مجلد الرسائل غير المرغوب فيها.', 'سجّل الدخول في التطبيق بالبريد نفسه ثم افتح «تذاكري».', 'إن حجز لك شخص آخر، اطلب منه إعادة إرسال التذكرة من تفاصيل الحجز.'],
      en: ['Check which e-mail the ticket was sent to, and look in the spam folder.', 'Sign in to the app with that same e-mail, then open "My tickets".', 'If someone else booked for you, ask them to resend the ticket from the order details.'],
    },
    notes: {
      ar: ['لا يمكن تغيير بريد حامل التذكرة ولا نقل التذكرة إلى شخص آخر.'],
      en: ['The holder\'s e-mail cannot be changed and a ticket cannot be transferred to someone else.'],
    },
    actions: ['open_my_tickets', 'contact_support'],
  },
  {
    key: 'pay_later',
    chip: { ar: 'الدفع لاحقًا', en: 'Pay later' },
    match: [/دفع لاحقا|ادفع لاحقا|ادفع بعدين|الدفع بعدين|تاجيل الدفع|مهله الدفع|اخر موعد للدفع|لم ادفع|غير مدفوع|بانتظار الدفع/, /pay(ing|ment)? later|pay after|unpaid|pending payment|payment deadline|deadline.*pay|auto.?cancel/, /يلغي.*تلقائ|الغاء تلقائ/],
    answer: {
      ar: 'يمكنك حجز المقاعد الآن والدفع لاحقًا. يُلغى الحجز غير المدفوع تلقائيًا قبل الفعالية بـ 48 ساعة.',
      en: 'You can reserve seats now and pay later. An unpaid booking is cancelled automatically 48 hours before the event.',
    },
    steps: {
      ar: ['افتح «تذاكري» ثم الحجز الذي ينتظر الدفع.', 'اضغط «ادفع الآن» وأكمل الدفع قبل الموعد المذكور في الحجز.'],
      en: ['Open "My tickets", then the booking that is waiting for payment.', 'Tap "Pay now" and complete the payment before the deadline shown on the booking.'],
    },
    notes: {
      ar: ['تصلك تذكيرات الدفع دائمًا ولا يمكن إيقافها، لأن الحجز يُلغى تلقائيًا إذا لم يكتمل الدفع.', 'تصدر التذاكر بعد اكتمال الدفع.'],
      en: ['Payment reminders are always sent and cannot be switched off, because the booking is cancelled automatically if it stays unpaid.', 'Tickets are issued once the payment is complete.'],
    },
    actions: ['open_order', 'contact_support'],
  },
  {
    key: 'hide_my_name',
    chip: { ar: 'إخفاء اسمي من قائمة الحضور', en: 'Hide my name from the attendee list' },
    match: [/اخفاء اسمي|اخفي اسمي|اخفاء اسم|اظهار اسمي|قائمه الحضور|قوائم الحضور|الخصوصيه|لا اريد ان يظهر/, /hide (my )?(name|profile)|attendee list|attendees list|privacy|who can see me|visibility/],
    answer: {
      ar: 'يمكنك إخفاء اسمك من قوائم الحضور من الإعدادات، لكل الفعاليات أو لفعالية بعينها.',
      en: 'You can hide your name from attendee lists in Settings — for every event or for one event only.',
    },
    steps: {
      ar: ['افتح «حسابي» ثم «الخصوصية والظهور».', 'أوقف مفتاح «أظهرني في قوائم الحضور» لإخفاء اسمك في كل الفعاليات.', 'أو أوقف الظهور لفعالية واحدة من القائمة أسفله.'],
      en: ['Open "Account", then "Privacy & visibility".', 'Turn off "Show me in attendee lists" to hide your name in every event.', 'Or turn visibility off for a single event in the list below it.'],
    },
    notes: {
      ar: ['يظهر في القائمة فقط من وافق على الظهور، ولا توجد رسائل خاصة بين الحضور.'],
      en: ['Only people who agreed to be listed appear, and there are no private messages between attendees.'],
    },
    actions: ['open_privacy_settings'],
  },
  {
    key: 'change_email',
    chip: { ar: 'تغيير البريد', en: 'Change my e-mail' },
    match: [/تغيير (البريد|الايميل|بريدي|ايميلي)|اغير (البريد|الايميل|بريدي|ايميلي)|تعديل (البريد|الايميل)|بريد (اخر|جديد|مختلف)|ايميل (اخر|جديد)/, /(change|update|edit|switch|different|new|another) (my |the |account )?e-?mail/],
    answer: {
      ar: 'لا يمكن تغيير بريد الحساب من التطبيق، لأن تذاكرك مرتبطة به.',
      en: 'The account e-mail cannot be changed from the app, because your tickets are tied to it.',
    },
    steps: {
      ar: ['يمكنك تعديل الاسم والصورة والمسمى الوظيفي من «حسابي» ثم «تعديل الملف الشخصي».', 'إن احتجت استخدام بريد آخر، تواصل مع الدعم.'],
      en: ['You can edit your name, photo and job title under "Account", then "Edit profile".', 'If you need to use another e-mail, contact support.'],
    },
    notes: {
      ar: ['تُفتح كل تذكرة من حساب ببريد حاملها نفسه، ولا يمكن تغيير هذا البريد أو نقل التذكرة.'],
      en: ['Each ticket opens from an account with its holder\'s own e-mail; that e-mail cannot be changed and the ticket cannot be transferred.'],
    },
    actions: ['contact_support'],
  },
  {
    key: 'refund',
    match: [/استرجاع|استرداد|استرد|استرج|ثمن (ال)?تذكر|ارجاع (المبلغ|الفلوس|المال)|الغاء (الحجز|حجزي|الطلب)|الغي (الحجز|حجزي)/, /refund|money back|get (my )?money|cancel (my |the )?(booking|order|ticket)/],
    answer: {
      ar: 'يحق لصاحب الحجز فقط طلب الاسترجاع، حتى 48 ساعة قبل الفعالية، من تفاصيل الحجز.',
      en: 'Only the buyer can request a refund, up to 48 hours before the event, from the order details.',
    },
    steps: {
      ar: ['افتح «فعالياتي» ثم الحجز.', 'افتح «تفاصيل الحجز» واضغط «طلب استرجاع».'],
      en: ['Open "My tickets", then the booking.', 'Open "Order details" and tap "Request a refund".'],
    },
    notes: {
      ar: ['حامل التذكرة الذي لم يُجرِ الحجز لا يستطيع طلب الاسترجاع: يطلبه صاحب الحجز.', 'لا يتاح الاسترجاع خلال آخر 48 ساعة قبل الفعالية.'],
      en: ['A ticket holder who did not make the booking cannot request the refund: the buyer does.', 'Refunds are not available in the last 48 hours before the event.'],
    },
    actions: ['open_order', 'contact_support'],
  },
  {
    key: 'transfer_ticket',
    match: [/(نقل|تحويل|اعطاء|اهداء) (التذكره|تذكرتي|تذكره)|اعطي تذكرتي|شخص اخر يحضر/, /transfer.*ticket|give (my |the )?ticket|someone else (to )?(attend|use)|change (the )?ticket holder/],
    answer: {
      ar: 'لا يمكن نقل التذكرة إلى شخص آخر: كل تذكرة مرتبطة ببريد حاملها وتُفتح من حساب بهذا البريد.',
      en: 'A ticket cannot be transferred to someone else: each ticket is tied to its holder\'s e-mail and opens from an account with that e-mail.',
    },
    steps: {
      ar: ['إن لم تعد قادرًا على الحضور، يستطيع صاحب الحجز طلب الاسترجاع حتى 48 ساعة قبل الفعالية من تفاصيل الحجز.'],
      en: ['If you can no longer attend, the buyer can request a refund up to 48 hours before the event from the order details.'],
    },
    notes: { ar: [], en: [] },
    actions: ['open_order', 'contact_support'],
  },
  {
    key: 'notifications',
    match: [/اشعار/, /notification|reminder/, /تذكير/],
    answer: {
      ar: 'تتحكم في الإشعارات من «حسابي» ثم «الإشعارات»: تذكير الفعاليات والجلسات، تغييرات المنظّم، وردود المجتمع.',
      en: 'You control notifications under "Account", then "Notifications": event and session reminders, organizer changes and community replies.',
    },
    steps: {
      ar: ['تأكد من السماح بالإشعارات للتطبيق في إعدادات الهاتف.', 'افتح «حسابي» ثم «الإشعارات» وفعّل ما تريد.'],
      en: ['Make sure notifications are allowed for the app in your phone settings.', 'Open "Account", then "Notifications" and switch on what you want.'],
    },
    notes: {
      ar: ['تذكير الدفع إلزامي للحجوزات غير المدفوعة ولا يمكن إيقافه.'],
      en: ['Payment reminders are mandatory for unpaid bookings and cannot be switched off.'],
    },
    actions: ['open_notifications_settings'],
  },
];

const FALLBACK = {
  answer: {
    ar: 'لا أملك إجابة مؤكدة عن هذا السؤال. يمكنك اختيار أحد المواضيع المقترحة أو التواصل مع فريق الدعم.',
    en: 'I do not have a confirmed answer to this question. Pick one of the suggested topics or contact the support team.',
  },
};

module.exports = { ENTRIES, ACTION_LABELS, FALLBACK };
