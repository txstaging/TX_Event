'use strict';

/**
 * Demo data for the mobile app v3 screens (Figma `04 — Mobile App UI`): interests, TX communities, the event group,
 * a volunteer opportunity, a discount code, editorial news, help FAQ and legal texts, organizer profile, gates.
 *
 *   npm run db:seed            runs this after the base demo data
 *   npm run db:seed:mobile     adds it to a database that already has the base demo data
 *
 * Idempotent: every block looks for its own rows first. NOT for production.
 */
const config = require('../config');
const { sequelize, models: M } = require('./index');

const days = (n) => new Date(Date.now() + n * 86_400_000);

const INTERESTS = [
  ['entrepreneurship', 'Entrepreneurship', 'ريادة أعمال', 'rocket'],
  ['technology', 'Technology & AI', 'تقنية وذكاء اصطناعي', 'chip'],
  ['investment', 'Investment', 'استثمار', 'chart'],
  ['marketing', 'Marketing', 'تسويق', 'megaphone'],
  ['arts_culture', 'Arts & culture', 'فنون وثقافة', 'palette'],
  ['design', 'Design', 'تصميم', 'pen'],
  ['education', 'Education', 'تعليم', 'book'],
  ['fintech', 'Fintech', 'تقنية مالية', 'card'],
  ['health', 'Health', 'صحة', 'heart'],
  ['sustainability', 'Sustainability', 'استدامة', 'leaf'],
  ['media', 'Media', 'إعلام', 'mic'],
  ['social_impact', 'Social impact', 'أثر اجتماعي', 'hands'],
  ['ecommerce', 'E-commerce', 'تجارة إلكترونية', 'bag'],
  ['career', 'Career & jobs', 'وظائف ومسار مهني', 'briefcase'],
  ['events_industry', 'Event industry', 'صناعة الفعاليات', 'ticket'],
];

const COMMUNITIES = [
  ['Entrepreneurs in Egypt', 'رواد الأعمال في مصر', 'Founders and operators', 'مؤسسون ورواد أعمال', ['entrepreneurship', 'investment'], true],
  ['AI in the region', 'الذكاء الاصطناعي في المنطقة', 'News, tools and jobs in AI across the Middle East', 'أخبار وأدوات ووظائف الذكاء الاصطناعي في الشرق الأوسط', ['technology'], true],
  ['Event makers', 'صنّاع الفعاليات', 'For organizers and event managers', 'للمنظمين ومديري الفعاليات', ['events_industry', 'marketing'], false],
  ['Startup investing', 'الاستثمار في الشركات الناشئة', 'Investors and founders', 'مستثمرون ومؤسسون', ['investment', 'fintech'], false],
  ['Digital marketing', 'التسويق الرقمي', 'Campaigns, tools and measurement', 'حملات وأدوات وقياس', ['marketing'], false],
];

const RULES = [
  { en: 'Respect everyone — no abuse or discrimination', ar: 'احترم الجميع، ولا للإساءة أو التمييز' },
  { en: 'No ads or repeated promotional messages', ar: 'لا إعلانات أو رسائل ترويجية متكررة' },
  { en: 'Do not share other people’s personal data', ar: 'لا تشارك بيانات شخصية لغيرك' },
];

const NEWS_CATEGORIES = [['investment', 'Investment', 'استثمار'], ['technology', 'Technology', 'تقنية'], ['tips', 'Tips', 'نصائح'], ['egypt', 'Egypt', 'مصر'], ['saudi', 'Saudi Arabia', 'السعودية'], ['uae', 'UAE', 'الإمارات']];

const HELP = [
  ['How do I get a refund for a ticket?', 'كيف أسترد ثمن تذكرة؟', 'Only the person who booked can ask for a refund, up to 48 hours before the event, from “Order details”.', 'صاحب الحجز فقط يمكنه طلب الاسترجاع حتى 48 ساعة قبل الفعالية، من «تفاصيل الطلب».'],
  ['I did not receive my ticket', 'لم تصلني التذكرة', 'Each ticket is sent to its holder’s e-mail. Sign in with that e-mail, or ask the person who booked to resend it from “Order details”.', 'تُرسل كل تذكرة إلى بريد صاحبها. سجّل الدخول بنفس البريد، أو اطلب ممن حجز إعادة الإرسال من «تفاصيل الطلب».'],
  ['What happens if I do not pay?', 'ماذا يحدث إذا لم أدفع؟', 'A reserved booking is cancelled automatically 48 hours before the event if it is still unpaid.', 'يُلغى الحجز غير المدفوع تلقائيًا قبل الفعالية بـ 48 ساعة.'],
  ['How do I hide my name from the attendee list?', 'كيف أخفي اسمي من قائمة الحضور؟', 'Account → Visibility in attendee lists. You can switch it off for all events or for one event.', 'من الحساب ← الظهور في قوائم الحضور. يمكنك الإيقاف لكل الفعاليات أو لفعالية واحدة.'],
];

const LEGAL = {
  terms: {
    title: { en: 'Terms of use', ar: 'شروط الاستخدام' },
    sections: [
      [{ en: '1. Using the app', ar: '1. استخدام التطبيق' }, { en: 'TX EVENTS lets you discover events, book tickets and join communities. An account is required to book, take part in communities and volunteer.', ar: 'يتيح لك TX EVENTS اكتشاف الفعاليات وحجز التذاكر والانضمام إلى المجتمعات. يلزم إنشاء حساب للحجز والمشاركة في المجتمعات والتطوع.' }],
      [{ en: '2. Booking, payment and refunds', ar: '2. الحجز والدفع والاسترجاع' }, { en: 'You can reserve seats and pay later. An unpaid booking is cancelled automatically 48 hours before the event. Only the person who booked may ask for a refund, up to 48 hours before the event.', ar: 'يمكن حجز المقاعد والدفع لاحقًا. يُلغى الحجز غير المدفوع تلقائيًا قبل الفعالية بـ 48 ساعة. يحق لصاحب الحجز فقط طلب الاسترجاع حتى 48 ساعة قبل الفعالية.' }],
      [{ en: '3. Communities and content', ar: '3. المجتمعات والمحتوى' }, { en: 'Follow the community rules. The TX team reviews reported content and may hide content that breaks the rules.', ar: 'التزم بقواعد المجتمع. يراجع فريق TX المحتوى المُبلَّغ عنه، ويمكنه إخفاء المحتوى المخالف.' }],
    ],
  },
  privacy: {
    title: { en: 'Privacy policy', ar: 'سياسة الخصوصية' },
    sections: [
      [{ en: '1. What others can see', ar: '1. ما يظهر للآخرين' }, { en: 'Your name, photo, job title and company appear in an event’s attendee list only if you agree, and you can switch this off at any time in Settings. Your e-mail and tickets are never shown to anyone.', ar: 'يظهر اسمك وصورتك ووظيفتك وشركتك في قائمة الحضور فقط إذا وافقت، ويمكنك الإلغاء في أي وقت من الإعدادات. لا يظهر بريدك الإلكتروني أو تذاكرك لأي شخص.' }],
      [{ en: '2. Deleting your account', ar: '2. حذف الحساب' }, { en: 'Deleting your account removes your profile, interests, memberships, posts and comments. It cannot be undone.', ar: 'حذف الحساب يزيل ملفك الشخصي واهتماماتك وعضوياتك ومنشوراتك وتعليقاتك، ولا يمكن التراجع عنه.' }],
    ],
  },
};

async function seedMobile() {
  if (config.isProd) throw new Error('Refusing to seed a production database.');
  const org = await M.Organization.findOne({ where: { slug: 'transformix-events' } });
  if (!org) throw new Error('Base demo data is missing — run `npm run db:seed` first.');
  const event = await M.Event.findOne({ where: { slug: 'future-founders-summit-2026' } });
  const owner = await M.User.findOne({ where: { email: 'sara@txevents.example' } });
  const done = [];

  await sequelize.transaction(async (transaction) => {
    const t = { transaction };

    // ── Organizer profile (M-08e) ─────────────────────────────
    if (!org.logoUrl && !Object.keys(org.about || {}).length) {
      await org.update({ about: { en: 'Transformix Events organizes business and startup events across Egypt and the region.', ar: 'تنظّم ترانسفورميكس فعاليات الأعمال والشركات الناشئة في مصر والمنطقة.' }, city: 'Cairo', verified: true, foundedYear: 2015 }, t);
      done.push('organizer profile');
    }

    // ── Interests (M-03c, M-14h, Home) ────────────────────────
    const interests = {};
    for (const [i, [key, en, ar, icon]] of INTERESTS.entries()) {
      const [row] = await M.Interest.findOrCreate({ where: { key }, defaults: { name: { en, ar }, icon, sortOrder: i }, transaction });
      interests[key] = row;
    }
    if (event) {
      for (const key of ['entrepreneurship', 'investment', 'technology']) {
        await M.EventInterest.findOrCreate({ where: { eventId: event.id, interestId: interests[key].id }, transaction });
      }
    }
    done.push(`${INTERESTS.length} interests`);

    // ── Attendee profiles: job title, company, interests, attendee-list consent (M-11g) ──
    if (event) {
      const profiles = await M.ProfessionalProfile.findAll({ where: { eventId: event.id }, transaction });
      const keys = Object.keys(interests);
      for (const [i, p] of profiles.entries()) {
        const user = await M.User.findByPk(p.userId, { transaction });
        if (!user || user.company) continue;
        const [first, ...rest] = user.fullName.split(' ');
        await user.update({ firstName: first, lastName: rest.join(' '), headline: p.jobTitle, company: p.company, onboardingCompletedAt: new Date() }, t);
        for (const key of [keys[i % keys.length], keys[(i + 2) % keys.length], 'entrepreneurship']) {
          await M.UserInterest.findOrCreate({ where: { userId: user.id, interestId: interests[key].id }, transaction });
        }
        const has = await M.ConsentRecord.findOne({ where: { userId: user.id, eventId: event.id, purpose: 'attendee_list', isCurrent: true }, transaction });
        if (!has) await M.ConsentRecord.create({ userId: user.id, eventId: event.id, purpose: 'attendee_list', granted: true, isCurrent: true, source: 'mobile_app' }, t);
      }
      done.push(`${profiles.length} attendee profiles`);
    }

    // ── TX communities (M-12b) + the event group (M-11i) ──────
    if (M.Community) {
      for (const [i, [en, ar, tagEn, tagAr, keys, featured]] of COMMUNITIES.entries()) {
        const existing = (await M.Community.findAll({ where: { kind: 'tx' }, transaction })).find((c) => c.name && c.name.en === en);
        if (existing) continue;
        const community = await M.Community.create({ kind: 'tx', name: { en, ar }, tagline: { en: tagEn, ar: tagAr }, description: { en: `${tagEn}. A space to share news, questions and experience.`, ar: `${tagAr}. مساحة لتبادل الأخبار والأسئلة والتجارب.` }, rules: RULES, official: true, featured: featured && i === 1, status: 'active', createdBy: owner ? owner.id : null }, t);
        for (const key of keys) await M.CommunityInterest.create({ communityId: community.id, interestId: interests[key].id }, t);
      }
      if (event) {
        const { ensureEventGroup } = require('../modules/community/community.service');
        const group = await ensureEventGroup(event, { transaction });
        const holders = await M.Ticket.findAll({ where: { eventId: event.id, status: 'active' }, attributes: ['holderUserId'], transaction });
        for (const h of holders) {
          if (h.holderUserId) await M.CommunityMember.findOrCreate({ where: { communityId: group.id, userId: h.holderUserId }, transaction });
        }
        await group.update({ memberCount: await M.CommunityMember.count({ where: { communityId: group.id }, transaction }) }, t);
        if (owner && !(await M.CommunityPost.count({ where: { communityId: group.id }, transaction }))) {
          await M.CommunityPost.create({ communityId: group.id, userId: owner.id, type: 'announcement', body: 'نُقلت جلسة «حلقة المستثمرين» إلى القاعة 4. الموعد كما هو.', pinned: true, fromOrganizer: true }, t);
          await group.update({ postCount: 1 }, t);
        }
      }
      done.push('communities + event group');
    }

    // ── Volunteering (M-17a) ──────────────────────────────────
    if (M.VolunteerOpportunity && event && !(await M.VolunteerOpportunity.count({ where: { eventId: event.id }, transaction }))) {
      const shiftStart = new Date(event.startsAt.getTime() - 3_600_000);
      const opp = await M.VolunteerOpportunity.create({
        eventId: event.id, organizationId: org.id,
        title: { en: 'Volunteer at Future Founders Summit 2026', ar: 'تطوّع في تنظيم «قمة رواد المستقبل 2026»' },
        description: { en: 'We are looking for volunteers to welcome guests and organize the halls on the event day.', ar: 'نبحث عن متطوعين للمساعدة في استقبال الضيوف وتنظيم القاعات يوم الفعالية.' },
        status: 'open', shiftStartsAt: shiftStart, shiftEndsAt: new Date(shiftStart.getTime() + 8 * 3_600_000), applicationDeadline: new Date(event.startsAt.getTime() - 10 * 86_400_000),
        venueName: { en: 'Cairo International Convention Center', ar: 'مركز القاهرة الدولي للمؤتمرات' }, city: 'Cairo',
        perks: [{ en: 'Volunteering certificate', ar: 'شهادة تطوع' }, { en: 'Free entry to the event', ar: 'دخول مجاني للفعالية' }, { en: 'Meal', ar: 'وجبة' }],
        respondWithinDays: 3, gate: { en: 'B · Volunteers', ar: 'B · المتطوعون' }, reportAt: new Date(shiftStart.getTime() - 1_800_000), openedAt: new Date(), createdBy: owner ? owner.id : null,
      }, t);
      const roles = [['Reception & registration', 'الاستقبال والتسجيل', 20], ['Hall organization', 'تنظيم القاعات', 24], ['Photography', 'التصوير', 6], ['Technical support', 'الدعم الفني', 10]];
      for (const [i, [en, ar, capacity]] of roles.entries()) await M.VolunteerRole.create({ eventId: event.id, opportunityId: opp.id, name: { en, ar }, capacity, sortOrder: i }, t);
      done.push('volunteer opportunity');
    }

    // ── Discount code (M-09c «EARLY10») + gates (M-10b, M-11f) ─
    if (M.Coupon && event) {
      await M.Coupon.findOrCreate({ where: { eventId: event.id, code: 'EARLY10' }, defaults: { description: 'Early bird 10%', percentOff: 10, maxRedemptions: 500, status: 'active', endsAt: event.startsAt, createdBy: owner ? owner.id : null }, transaction });
      await M.PassType.update({ gate: 'A' }, { where: { eventId: event.id, gate: null }, transaction });
      const venue = await M.Venue.findOne({ where: { eventId: event.id }, order: [['createdAt', 'ASC']], transaction });
      if (venue && !(venue.gates || []).length) {
        await venue.update({ gates: [{ code: 'A', name: { en: 'Gate A', ar: 'البوابة A' }, floorLabel: 'Ground' }, { code: 'B', name: { en: 'Gate B · volunteers', ar: 'البوابة B · المتطوعون' }, floorLabel: 'Ground' }] }, t);
        const rooms = await M.Room.findAll({ where: { venueId: venue.id }, transaction });
        for (const [i, r] of rooms.entries()) await r.update({ walkingMinutesFromGate: { A: 2 + i, B: 4 + i } }, t);
      }
      done.push('coupon EARLY10 + gates');
    }

    // ── Editorial news (M-13a) ────────────────────────────────
    if (M.NewsCategory) {
      for (const [i, [key, en, ar]] of NEWS_CATEGORIES.entries()) await M.NewsCategory.findOrCreate({ where: { key }, defaults: { name: { en, ar }, sortOrder: i }, transaction });
      if (!(await M.NewsItem.count({ where: { scope: 'platform' }, transaction }))) {
        const article = (categoryKey, en, ar, bodyEn, bodyAr, ago, extra = {}) => M.NewsItem.create({
          scope: 'platform', eventId: null, feed: 'event_news', type: 'industry', categoryKey, title: { en, ar }, excerpt: { en, ar }, body: { en: bodyEn, ar: bodyAr },
          status: 'published', sourceType: 'official', authorLabel: 'TX editorial team', audience: { all: true }, publishedAt: days(-ago), publishedBy: owner ? owner.id : null, createdBy: owner ? owner.id : null, updatedBy: owner ? owner.id : null, ...extra,
        }, t);
        await article('investment', 'New funds worth $500m for startups in the region', 'صناديق جديدة بقيمة 500 مليون دولار للشركات الناشئة في المنطقة',
          'Three regional investment funds announced this week that they are allocating $500 million to support early-stage startups in Egypt, Saudi Arabia and the UAE.\n\nThe funds focus on fintech, education and artificial intelligence, with mentoring programmes for founders and direct meetings with investors during first-quarter events.',
          'أعلنت ثلاثة صناديق استثمارية إقليمية هذا الأسبوع عن تخصيص 500 مليون دولار لدعم الشركات الناشئة في مراحلها الأولى في مصر والسعودية والإمارات.\n\nوتركّز الصناديق على قطاعات التقنية المالية والتعليم والذكاء الاصطناعي، مع برامج إرشاد للمؤسسين ولقاءات مباشرة مع المستثمرين خلال فعاليات الربع الأول.',
          0, { featured: true, relatedEventId: event ? event.id : null, relatedEventNote: { en: 'Direct meetings with investors', ar: 'لقاءات مباشرة مع المستثمرين' } });
        await article('technology', 'Riyadh to host an AI week in February', 'الرياض تستضيف أسبوعًا للذكاء الاصطناعي في فبراير', 'The week brings companies together around practical AI tools.', 'يجمع الأسبوع الشركات حول أدوات الذكاء الاصطناعي العملية.', 1);
        await article('tips', 'Quick guide: how to prepare for a big expo in 3 days', 'دليل سريع: كيف تستعد لمعرض كبير خلال 3 أيام', 'Plan your sessions, book meetings early and keep your ticket offline.', 'خطّط لجلساتك، واحجز لقاءاتك مبكرًا، واحتفظ بتذكرتك بدون إنترنت.', 2);
        await article('uae', 'Dubai announces its business events calendar for the first quarter', 'دبي تعلن تقويم فعاليات الأعمال للربع الأول', 'The calendar lists the main business events of the quarter.', 'يضم التقويم أهم فعاليات الأعمال في الربع الأول.', 3);
        done.push('4 news articles');
      }
    }

    // ── Help centre + legal texts (M-14e, M-14j) ──────────────
    if (M.HelpFaqItem && !(await M.HelpFaqItem.count({ transaction }))) {
      for (const [i, [qEn, qAr, aEn, aAr]] of HELP.entries()) await M.HelpFaqItem.create({ question: { en: qEn, ar: qAr }, answer: { en: aEn, ar: aAr }, sortOrder: i }, t);
      done.push('help FAQ');
    }
    if (M.AppDocument) {
      for (const [kind, doc] of Object.entries(LEGAL)) {
        await M.AppDocument.findOrCreate({ where: { kind }, defaults: { title: doc.title, sections: doc.sections.map(([title, body]) => ({ title, body })), version: 1 }, transaction });
      }
      done.push('terms + privacy');
    }
  });

  console.log(`Mobile v3 demo data: ${done.join(' · ')}`);
}

if (require.main === module) {
  seedMobile()
    .then(() => sequelize.close())
    .catch(async (err) => {
      console.error(err);
      await sequelize.close().catch(() => {});
      process.exit(1);
    });
}

module.exports = { seedMobile };
