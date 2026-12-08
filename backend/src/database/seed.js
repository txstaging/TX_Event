'use strict';

/**
 * Demo data modelled on the Figma prototype (TX EVENTS): organization "Transformix Events",
 * event "Future Founders Summit 2026", six pass types with the entitlement matrix, sessions, speakers,
 * sponsors, news, attendees with tickets/consents/profiles.
 *
 *   npm run db:seed            (idempotent: skips if the demo organization already exists)
 *
 * NOT for production. Demo password for every seeded staff user: see DEMO_PASSWORD below.
 */
const bcrypt = require('bcryptjs');
const { Op } = require('sequelize');
const config = require('../config');
const { sequelize, models } = require('./index');
const C = require('../shared/constants');
const { randomToken, shortCode } = require('../shared/crypto');
const eventsService = require('../modules/events/events.service');

const DEMO_PASSWORD = 'Demo-Passw0rd!';
const M = models;
const hours = (d, h) => new Date(d.getTime() + h * 3_600_000);

async function seed() {
  if (config.isProd) throw new Error('Refusing to seed a production database.');
  if (await M.Organization.findOne({ where: { slug: 'transformix-events' } })) {
    console.log('Demo data already present — nothing to do.');
    return;
  }

  const hash = await bcrypt.hash(DEMO_PASSWORD, config.auth.bcryptRounds);
  const adminHash = await bcrypt.hash(config.seed.platformAdminPassword, config.auth.bcryptRounds);

  await sequelize.transaction(async (transaction) => {
    const t = { transaction };

    // ── Platform admin ────────────────────────────────────────
    await M.User.findOrCreate({
      where: { email: config.seed.platformAdminEmail },
      defaults: { fullName: 'Karim Adel', passwordHash: adminHash, isPlatformAdmin: true, status: 'active', emailVerifiedAt: new Date() },
      transaction,
    });

    // ── Organization & team ───────────────────────────────────
    const org = await M.Organization.create({
      name: 'Transformix Events', nameAr: 'ترانسفورميكس للفعاليات', slug: 'transformix-events',
      defaults: { language: 'en', fallbackLanguage: 'ar', timezone: 'Africa/Cairo', currency: 'EGP', brand: { primaryColor: '#7CBC0E' } },
    }, t);

    const staff = async (email, fullName) => M.User.create({ email, fullName, passwordHash: hash, organizationId: org.id, status: 'active', emailVerifiedAt: new Date() }, t);
    const sara = await staff('sara@txevents.example', 'Sara Mahmoud');
    const omar = await staff('omar@txevents.example', 'Omar Khaled');
    const lina = await staff('lina@txevents.example', 'Lina Adel');
    const nadia = await staff('nadia@txevents.example', 'Nadia Rashed');
    const gate = await staff('gate07@txevents.example', 'Gate staff 07');

    // ── Event ─────────────────────────────────────────────────
    const start = new Date(Date.now() + 30 * 86_400_000);
    start.setUTCHours(7, 0, 0, 0); // 09:00 Cairo
    const event = await M.Event.create({
      organizationId: org.id,
      slug: 'future-founders-summit-2026',
      name: { en: 'Future Founders Summit 2026', ar: 'قمة رواد المستقبل ٢٠٢٦' },
      shortDescription: { en: 'Connecting founders with investors.', ar: 'ربط رواد الأعمال بالمستثمرين.' },
      description: { en: 'Three days of keynotes, workshops, investor meetings and a startup showcase in Cairo.', ar: 'ثلاثة أيام من الكلمات الرئيسية وورش العمل ولقاءات المستثمرين ومعرض الشركات الناشئة في القاهرة.' },
      goals: { en: ['Connect founders with investors', 'Hands-on workshops in funding and AI', 'Showcase the latest startups in Egypt'], ar: ['ربط رواد الأعمال بالمستثمرين', 'ورش عملية في التمويل والذكاء الاصطناعي', 'عرض أحدث المنتجات الناشئة في مصر'] },
      type: 'conference', status: 'open',
      startsAt: start, endsAt: hours(start, 24 * 2 + 9),
      timezone: 'Africa/Cairo', defaultLanguage: 'en', fallbackLanguage: 'ar', currency: 'EGP',
      city: 'Cairo', country: 'EG', venueSummary: 'CICC · Cairo', registrationCapacity: 3000,
      legalNotices: { terms: { en: 'Terms of use', ar: 'شروط الاستخدام' }, privacy: { en: 'Privacy policy', ar: 'سياسة الخصوصية' } },
      brand: { primaryColor: '#7CBC0E' },
      version: 14, publishedVersion: 14, publishedAt: new Date(), publishedBy: sara.id, createdBy: sara.id, updatedBy: sara.id,
      settings: { feesPercent: 0, taxPercent: 0, zoneCapacities: {} },
    }, t);
    await eventsService.provision(event, transaction);
    await M.EventVersion.create({ eventId: event.id, version: 14, state: 'published', snapshot: eventsService.snapshot(event), editedBy: sara.id, publishedBy: sara.id, note: 'Seed' }, t);

    // ── Roles (US-01) ─────────────────────────────────────────
    const role = (user, r, permissions = [], eventId = event.id) => M.RoleAssignment.create({ userId: user.id, organizationId: org.id, eventId, role: r, permissions, createdBy: sara.id }, t);
    await role(sara, C.ROLE.OWNER, [], null);
    await role(omar, C.ROLE.EVENT_MANAGER);
    await role(lina, C.ROLE.FINANCE, [C.EXTRA_PERMISSION.SUPERVISOR]);
    await role(nadia, C.ROLE.EVENT_MANAGER, [C.EXTRA_PERMISSION.EMERGENCY_PUBLISHING]);
    await role(gate, C.ROLE.GATE_STAFF);

    // ── Venues, zones, rooms, tracks ──────────────────────────
    const cicc = await M.Venue.create({ eventId: event.id, name: { en: 'Cairo International Convention Center', ar: 'مركز القاهرة الدولي للمؤتمرات' }, city: 'Cairo', floors: 3, status: 'published', createdBy: sara.id }, t);
    await M.Venue.create({ eventId: event.id, name: { en: 'Startup Village tent', ar: 'خيمة قرية الشركات الناشئة' }, city: 'Cairo', floors: 1, status: 'published', createdBy: sara.id }, t);
    const zone = (code, en, ar, floor) => M.VenueZone.create({ eventId: event.id, venueId: cicc.id, code, name: { en, ar }, floor }, t);
    const z1 = await zone('Z1', 'Main entrance & Hall A', 'المدخل الرئيسي والقاعة أ', 'Ground');
    const z2 = await zone('Z2', 'Exhibition hall', 'قاعة المعرض', 'Ground');
    const z3 = await zone('Z3', 'Startup zone', 'منطقة الشركات الناشئة', 'Level 1');
    const z4 = await zone('Z4', 'Investor lounge', 'صالة المستثمرين', 'Level 1');
    const z5 = await zone('Z5', 'Workshops', 'الورش', 'Level 2');
    const room = (z, en, ar, capacity) => M.Room.create({ eventId: event.id, venueId: cicc.id, zoneId: z.id, name: { en, ar }, capacity, floorLabel: z.floor }, t);
    const hallA = await room(z1, 'Hall A', 'القاعة أ', 1200);
    const room2 = await room(z3, 'Room 2', 'القاعة ٢', 120);
    const room3 = await room(z4, 'Room 3', 'القاعة ٣', 60);
    const room4 = await room(z4, 'Room 4', 'القاعة ٤', 80);
    const lab1 = await room(z5, 'Lab 1', 'المعمل ١', 30);
    const foyer = await room(z2, 'Foyer', 'البهو', null);
    const trackDefs = [['Main stage', 'المسرح الرئيسي', '#0A3F8B'], ['Startup', 'الشركات الناشئة', '#00B3C9'], ['Invest', 'الاستثمار', '#5D1777'], ['Workshop', 'الورش', '#7CBC0E'], ['Networking', 'التواصل', '#F59E0B']];
    const tracks = {};
    for (const [i, [en, ar, color]] of trackDefs.entries()) tracks[en] = await M.Track.create({ eventId: event.id, name: { en, ar }, color, sortOrder: i }, t);

    // ── Speakers ──────────────────────────────────────────────
    const speakerDefs = [
      ['Nour Saleh', 'نور صالح', 'mentor', 'Partner', 'Delta Ventures', 'nour@delta.example'],
      ['Karim Fawzy', 'كريم فوزي', 'speaker', 'Founder', 'PayLink', 'karim@paylink.example'],
      ['Mona Hassan', 'منى حسن', 'speaker', 'CTO', 'Nile AI', 'mona@nileai.example'],
      ['Rami Nabil', 'رامي نبيل', 'speaker', 'Data lead', 'Souq', 'rami@souq.example'],
      ['Layla Adel', 'ليلى عادل', 'investor', 'Investor', 'Gulf Angels', 'layla@gulfangels.example'],
    ];
    const speakers = {};
    for (const [en, ar, r, title, company, email] of speakerDefs) {
      speakers[en] = await M.Speaker.create({ eventId: event.id, fullName: { en, ar }, role: r, title: { en: title }, company, email, bio: { en: `${en} — ${title}, ${company}.` }, status: 'published', version: 1, createdBy: omar.id, updatedBy: omar.id, publishedBy: sara.id, publishedAt: new Date() }, t);
    }

    // ── Sessions (day 1) ──────────────────────────────────────
    const types = Object.fromEntries((await M.SessionType.findAll({ where: { eventId: event.id }, transaction })).map((s) => [s.key, s]));
    const slot = (h, m = 0) => hours(start, h - 9 + m / 60); // hours after 09:00 Cairo (start)
    const mk = async (title, ar, track, rm, type, from, to, group, capacity, rule, spk = [], booked = 0) => {
      const s = await M.Session.create({ eventId: event.id, trackId: tracks[track].id, roomId: rm.id, sessionTypeId: types[type].id, title: { en: title, ar }, description: { en: `${title}.` }, startsAt: from, endsAt: to, capacity, bookedCount: booked, bookingRule: rule, accessGroup: group, status: 'published', createdBy: omar.id, updatedBy: omar.id, publishedBy: sara.id, publishedAt: new Date() }, t);
      for (const [i, name] of spk.entries()) await M.SessionSpeaker.create({ sessionId: s.id, speakerId: speakers[name].id, sortOrder: i }, t);
      return s;
    };
    await mk('Opening keynote: AI in events', 'الكلمة الافتتاحية: الذكاء الاصطناعي في الفعاليات', 'Main stage', hallA, 'keynote', slot(10), slot(10, 45), 'main_stage', 1200, 'first_come', ['Mona Hassan'], 0);
    await mk('Future of Gulf fintech', 'مستقبل التكنولوجيا المالية في الخليج', 'Main stage', hallA, 'panel', slot(11), slot(12, 30), 'main_stage', 1200, 'first_come', ['Karim Fawzy', 'Layla Adel']);
    await mk('Scaling startup ops', 'توسيع عمليات الشركات الناشئة', 'Startup', room2, 'talk', slot(10, 45), slot(11, 30), 'startup', 120, 'first_come', ['Rami Nabil']);
    await mk('Investor panel: Series A', 'حلقة المستثمرين: السلسلة أ', 'Invest', room4, 'panel', slot(11, 30), slot(12, 15), 'invest', 80, 'invite_only', ['Layla Adel', 'Nour Saleh']);
    await mk('Hands-on: event analytics', 'تطبيقي: تحليلات الفعاليات', 'Workshop', lab1, 'workshop', slot(12, 15), slot(13, 45), 'workshops', 30, 'booking_required', ['Rami Nabil'], 18);
    await mk('Pitch competition — heats', 'مسابقة العروض — التصفيات', 'Startup', room3, 'competition', slot(13), slot(14), 'startup', null, 'first_come', ['Nour Saleh']);
    await mk('Networking lunch', 'غداء التواصل', 'Networking', foyer, 'networking', slot(13), slot(14), null, null, 'first_come');

    // ── Sponsors / exhibitors ─────────────────────────────────
    const booth = (code, zoneRow) => M.Booth.create({ eventId: event.id, code, zoneId: zoneRow.id }, t);
    const partnerDefs = [['PayLink', 'sponsor', 'Fintech', 'Gold', 'B-12'], ['Nile AI', 'exhibitor', 'AI & Data', null, 'A-04'], ['GreenGrid', 'exhibitor', 'Climate tech', null, 'C-07'], ['Souq Logistics', 'exhibitor', 'Logistics', null, null]];
    for (const [name, kind, category, tier, code] of partnerDefs) {
      const b = code ? await booth(code, z2) : null;
      await M.Partner.create({ eventId: event.id, kind, name: { en: name }, category, tier, boothId: b ? b.id : null, websiteUrl: `https://${name.toLowerCase().replace(/\s+/g, '')}.example`, description: { en: `${name} at the summit.` }, status: 'published', version: 1, createdBy: omar.id, updatedBy: omar.id, publishedBy: sara.id, publishedAt: new Date() }, t);
    }

    // ── FAQ & pages ───────────────────────────────────────────
    const faq = [
      ['Where can I park on Day 1?', 'أين يمكنني ركن سيارتي في اليوم الأول؟', 'Parking P2 is full. Use P4 with a shuttle every 10 minutes.', 'موقف P2 ممتلئ. استخدم P4 مع حافلة كل ١٠ دقائق.'],
      ['Is the lounge included in Business?', 'هل الصالة مشمولة في تذكرة الأعمال؟', 'Yes, the Business pass includes the lounge.', 'نعم، تذكرة الأعمال تشمل الصالة.'],
      ['What time does registration open?', 'متى يبدأ التسجيل؟', 'Registration desks open at 08:00 each day.', 'تفتح مكاتب التسجيل الساعة ٨ صباحًا كل يوم.'],
      ['Can I bring a laptop to workshops?', null, 'Yes, laptops are welcome in Lab 1 and Lab 2.', null],
    ];
    for (const [qEn, qAr, aEn, aAr] of faq) await M.FaqItem.create({ eventId: event.id, question: { en: qEn, ...(qAr ? { ar: qAr } : {}) }, answer: { en: aEn, ...(aAr ? { ar: aAr } : {}) }, status: 'published', lastVerifiedAt: new Date(), createdBy: omar.id, updatedBy: omar.id, publishedBy: sara.id, publishedAt: new Date() }, t);

    // ── Pass types & entitlement matrix (TK-01) ───────────────
    const passDefs = [
      ['visitor', 'Visitor', 'زائر', 0, 1000, ['Exhibition hall', 'Expo access'], { applicationRequired: false }],
      ['standard', 'Standard', 'قياسي', 45000, 800, ['Main stage', 'Startup zone', 'Talks'], {}],
      ['engage', 'Engage', 'تفاعلي', 90000, 300, ['Everything in Standard', 'Workshop booking'], { popular: true }],
      ['business', 'Business', 'أعمال', 240000, 200, ['Everything in Engage', 'Business lounge', '1:1 meetings'], { meetingEligible: true, allowReentry: true }],
      ['exhibitor', 'Exhibitor', 'عارض', 0, 120, ['Booth staff access'], { allocated: true }],
      ['investor', 'Investor', 'مستثمر', 0, 80, ['Everything in Business', 'Investor lounge'], { applicationRequired: true, meetingEligible: true, allowReentry: true }],
    ];
    const passes = {};
    for (const [i, [key, en, ar, price, quota, benefits, extra]] of passDefs.entries()) {
      passes[key] = await M.PassType.create({ eventId: event.id, key, name: { en, ar }, priceMinor: price, quota, status: 'on_sale', days: [1, 2, 3], benefits: benefits.map((b) => ({ en: b })), sortOrder: i, upgradeMessage: { en: 'Upgrade your pass to attend this session.', ar: 'قم بترقية تذكرتك لحضور هذه الجلسة.' }, version: 3, createdBy: sara.id, updatedBy: sara.id, ...extra }, t);
    }
    const A = C.ACCESS;
    const matrix = {
      // [zones Z1 Z2 Z3 Z4 Z5] [groups main_stage startup workshops invest] [benefit meetings]
      visitor:   { zones: [A.INCLUDED, A.INCLUDED, A.PROHIBITED, A.PROHIBITED, A.PROHIBITED], groups: [A.UPGRADE, A.UPGRADE, A.UPGRADE, A.PROHIBITED], meetings: A.PROHIBITED },
      standard:  { zones: [A.INCLUDED, A.INCLUDED, A.INCLUDED, A.PROHIBITED, A.PROHIBITED], groups: [A.INCLUDED, A.INCLUDED, A.UPGRADE, A.PROHIBITED], meetings: A.PROHIBITED },
      engage:    { zones: [A.INCLUDED, A.INCLUDED, A.INCLUDED, A.PROHIBITED, A.BOOKING_REQUIRED], groups: [A.INCLUDED, A.INCLUDED, A.BOOKING_REQUIRED, A.PROHIBITED], meetings: A.PROHIBITED },
      business:  { zones: [A.INCLUDED, A.INCLUDED, A.INCLUDED, A.INCLUDED, A.BOOKING_REQUIRED], groups: [A.INCLUDED, A.INCLUDED, A.BOOKING_REQUIRED, A.UPGRADE], meetings: A.INCLUDED },
      exhibitor: { zones: [A.INCLUDED, A.INCLUDED, A.INCLUDED, A.PROHIBITED, A.PROHIBITED], groups: [A.INCLUDED, A.INCLUDED, A.PROHIBITED, A.PROHIBITED], meetings: A.INCLUDED },
      investor:  { zones: [A.INCLUDED, A.INCLUDED, A.INCLUDED, A.INCLUDED, A.BOOKING_REQUIRED], groups: [A.INCLUDED, A.INCLUDED, A.BOOKING_REQUIRED, A.INCLUDED], meetings: A.INCLUDED },
    };
    const zoneRows = [z1, z2, z3, z4, z5];
    const groupKeys = ['main_stage', 'startup', 'workshops', 'invest'];
    const rules = [];
    for (const [key, m] of Object.entries(matrix)) {
      m.zones.forEach((access, i) => rules.push({ eventId: event.id, passTypeId: passes[key].id, subjectType: 'zone', subjectId: zoneRows[i].id, access }));
      m.groups.forEach((access, i) => rules.push({ eventId: event.id, passTypeId: passes[key].id, subjectType: 'session_group', subjectKey: groupKeys[i], access }));
      rules.push({ eventId: event.id, passTypeId: passes[key].id, subjectType: 'benefit', subjectKey: 'meetings', access: m.meetings });
    }
    await M.EntitlementRule.bulkCreate(rules, t);

    // ── Registration form ─────────────────────────────────────
    const form = await M.RegistrationForm.create({ eventId: event.id, name: 'Main registration', status: 'published', passTypeIds: ['visitor', 'standard', 'engage', 'business'].map((k) => passes[k].id), version: 4, publishedAt: new Date(), createdBy: sara.id, updatedBy: sara.id }, t);
    await M.RegistrationFormField.bulkCreate([
      { formId: form.id, section: 'about_you', key: 'full_name', type: 'short_text', label: { en: 'Full name', ar: 'الاسم الكامل' }, required: true, sortOrder: 0 },
      { formId: form.id, section: 'about_you', key: 'email', type: 'email', label: { en: 'Email', ar: 'البريد الإلكتروني' }, required: true, sortOrder: 1 },
      { formId: form.id, section: 'about_you', key: 'company', type: 'short_text', label: { en: 'Company', ar: 'الشركة' }, required: false, sortOrder: 2 },
      { formId: form.id, section: 'about_you', key: 'job_title', type: 'single_choice', label: { en: 'Role / job title', ar: 'الدور / المسمى الوظيفي' }, required: true, options: ['founder', 'investor', 'mentor', 'buyer', 'supplier', 'other'].map((v) => ({ value: v, label: { en: v[0].toUpperCase() + v.slice(1) } })), sortOrder: 3 },
      { formId: form.id, section: 'about_you', key: 'interests', type: 'interests', label: { en: 'Interests', ar: 'الاهتمامات' }, required: false, dataPurpose: 'agenda_and_matching', sortOrder: 4 },
    ], t);
    await M.RegistrationFormConsent.bulkCreate([
      { formId: form.id, purpose: 'marketing', text: { en: 'I agree to receive marketing messages from the organizer', ar: 'أوافق على تلقي رسائل تسويقية من المنظم' }, sortOrder: 0 },
      { formId: form.id, purpose: 'networking', text: { en: 'Show me in the attendee list for networking', ar: 'أظهر في قائمة الحضور للتواصل' }, sortOrder: 1 },
      { formId: form.id, purpose: 'ai_matchmaking', text: { en: 'Use my profile for AI match suggestions', ar: 'استخدم ملفي لاقتراحات التوافق' }, sortOrder: 2 },
      { formId: form.id, purpose: 'lead_sharing', text: { en: 'Share my details with exhibitors I visit', ar: 'شارك بياناتي مع العارضين الذين أزورهم' }, sortOrder: 3 },
    ], t);

    // ── News (NH-01) ──────────────────────────────────────────
    const news = async (feed, type, title, ar, status, extra = {}) => {
      const item = await M.NewsItem.create({ eventId: event.id, feed, type, title: { en: title, ar }, excerpt: { en: title, ar }, body: { en: title, ar }, status, sourceType: 'official', authorId: omar.id, authorLabel: 'Omar K.', audience: { all: true }, publishedAt: status === 'published' ? new Date() : null, publishedBy: status === 'published' ? sara.id : null, createdBy: omar.id, updatedBy: omar.id, ...extra }, t);
      await M.NewsVersion.create({ newsItemId: item.id, version: 1, status, snapshot: { title: item.title }, editedBy: omar.id, publishedBy: status === 'published' ? sara.id : null }, t);
      return item;
    };
    await news('operational', 'alert', 'Gate B closed — use Gate A', 'البوابة B مغلقة، ادخل من البوابة A', 'published', { isUrgent: true, version: 2 });
    await news('operational', 'agenda_update', 'Investor panel moved to Room 4', 'نُقلت جلسة المستثمرين إلى القاعة 4', 'published', { linkedRecordType: 'session' });
    await news('operational', 'announcement', 'Day 1 parking update', 'تحديث مواقف اليوم الأول', 'published', { version: 3 });
    await news('event_news', 'speaker_spotlight', 'Speaker spotlight: Nour Saleh', 'المتحدثة المميزة: نور صالح', 'draft', { linkedRecordType: 'speaker', linkedRecordId: speakers['Nour Saleh'].id });

    // ── Attendees, tickets, consents, profiles ────────────────
    let orderNo = 10390;
    const attendeeDefs = [
      ['ahmed.samir@mail.example', 'Ahmed Samir', 'business', 'founder', ['fintech', 'ai', 'logistics'], ['raise_funding'], 'Nile AI', 'Head of partnerships', true],
      ['rana.y@mail.example', 'Rana Youssef', 'standard', 'founder', ['fintech'], ['find_customers'], 'PayPlus', 'CEO', false],
      ['tarek@startup.example', 'Tarek Mansour', 'investor', 'investor', ['fintech', 'ai'], ['find_startups'], 'Cairo Angels', 'Partner', true],
      ['salma.i@mail.example', 'Salma Ibrahim', 'visitor', 'other', [], [], null, null, false],
      ['hossam.ali@mail.example', 'Hossam Ali', 'engage', 'supplier', ['logistics'], ['find_customers'], 'FleetOne', 'Sales director', true],
      ['mai.k@mail.example', 'Mai Khaled', 'business', 'mentor', ['ai', 'climate'], ['mentor_founders'], 'GreenGrid', 'Advisor', true],
      ['omar.f@mail.example', 'Omar Fathy', 'engage', 'founder', ['climate', 'ai'], ['raise_funding', 'find_investors'], 'ClimaTech', 'Founder', true],
      // Store-review account (fixed OTP, see REVIEW_ACCOUNT_* in .env) — a full attendee so reviewers see real screens.
      [config.auth.reviewAccount.email || 'review@txevents.example', 'App Review', 'business', 'founder', ['ai', 'fintech'], ['find_investors'], 'TX Events', 'Reviewer', true],
    ];
    for (const [email, fullName, passKey, netRole, interests, goals, company, jobTitle, networking] of attendeeDefs) {
      const user = await M.User.create({ email, fullName, preferredLanguage: 'ar', status: 'active', emailVerifiedAt: new Date() }, t);
      const pass = passes[passKey];
      await M.Registration.create({ eventId: event.id, userId: user.id, formId: form.id, formVersion: 4, passTypeId: pass.id, status: 'completed', answers: { full_name: fullName, email, company, job_title: netRole, interests }, completedAt: new Date() }, t);
      const consent = (purpose, granted) => M.ConsentRecord.create({ userId: user.id, eventId: event.id, purpose, granted, isCurrent: true, source: 'registration_form' }, t);
      await consent('marketing', true);
      await consent('networking', networking);
      await consent('ai_matchmaking', networking);
      await consent('lead_sharing', false);

      orderNo += 1;
      const total = pass.priceMinor;
      const order = await M.Order.create({ eventId: event.id, orderNumber: orderNo, buyerUserId: user.id, buyerName: fullName, buyerEmail: email, status: 'paid', currency: 'EGP', subtotalMinor: total, totalMinor: total, provider: 'mock', providerRef: `mock_${shortCode(8)}`, paidAt: new Date(), invoiceNumber: `INV-2026-${orderNo}` }, t);
      const item = await M.OrderItem.create({ orderId: order.id, eventId: event.id, passTypeId: pass.id, quantity: 1, unitPriceMinor: total, totalMinor: total, holders: [{ name: fullName, email }] }, t);
      const ticket = await M.Ticket.create({ eventId: event.id, orderId: order.id, orderItemId: item.id, passTypeId: pass.id, holderUserId: user.id, holderName: fullName, holderEmail: email, publicCode: `TKT-${shortCode(8)}`, qrToken: randomToken(32), status: 'active', issuedAt: new Date() }, t);
      await M.TicketStatusHistory.create({ ticketId: ticket.id, eventId: event.id, fromStatus: 'pending', toStatus: 'active', reasonCode: 'payment_settled', actorLabel: 'System' }, t);
      await pass.increment('soldCount', { transaction });

      if (networking) {
        await M.ProfessionalProfile.create({ userId: user.id, eventId: event.id, displayName: fullName, company, jobTitle, networkingRole: netRole, sectors: interests, goals, interests, stage: netRole === 'founder' ? 'seed' : null, geography: 'MENA', languages: ['ar', 'en'], visibility: 'visible' }, t);
      }
    }

    // Next order number continues after the seeded orders (see shared/services/counter.js).
    await M.Counter.create({ name: `order:${event.id}`, value: orderNo }, t);

    // ── Devices ───────────────────────────────────────────────
    await M.ScanDevice.create({ eventId: event.id, label: 'A-01', zoneId: z1.id, staffUserId: gate.id, status: 'active', createdBy: sara.id }, t);
    await M.ScanDevice.create({ eventId: event.id, label: 'L-01', zoneId: z4.id, status: 'active', createdBy: sara.id }, t);

    console.log('\nDemo data created.');
    console.log(`  Platform admin : ${config.seed.platformAdminEmail} / ${config.seed.platformAdminPassword}`);
    console.log(`  Organizer owner: sara@txevents.example / ${DEMO_PASSWORD}`);
    console.log(`  Event manager  : omar@txevents.example / ${DEMO_PASSWORD}`);
    console.log(`  Finance + supervisor: lina@txevents.example / ${DEMO_PASSWORD}`);
    console.log(`  Gate staff     : gate07@txevents.example / ${DEMO_PASSWORD}`);
    console.log('  Attendees sign in with an e-mail OTP, e.g. ahmed.samir@mail.example');
    if (config.auth.reviewAccount.email && config.auth.reviewAccount.otp) {
      console.log(`  Store review   : ${config.auth.reviewAccount.email} / OTP ${config.auth.reviewAccount.otp}`);
    }
    console.log('');
    console.log(`  Event id: ${event.id}`);
  });
}

if (require.main === module) {
  seed()
    .then(() => sequelize.close())
    .catch(async (err) => {
      console.error(err);
      await sequelize.close().catch(() => {});
      process.exit(1);
    });
}

module.exports = { seed, DEMO_PASSWORD };
