import { adminPath, http, httpList, source } from '@/lib/api';
import { ago, fmtDate, fmtDay, fmtDayTime, fmtTime, humanize, tx } from '@/lib/txAdapt';
import { ATTENDEE_TOTAL, attendeesMock, attendeeDetailMock, formsMock, formDetailMock } from './mock';

// ── enum maps (backend lowercase snake_case ⇄ labels the pages show) ─────────────────────────────────
const TICKET = { pending: 'Pending', active: 'Active', checked_in: 'Checked in', refunded: 'Refunded', revoked: 'Revoked', expired: 'Expired' };
const TICKET_FILTER = Object.fromEntries(Object.entries(TICKET).map(([k, v]) => [v, k]));
const CHIP = { marketing: 'Mkt', networking: 'Net', ai_matchmaking: 'AI', lead_sharing: 'Leads' };
const CHIP_FILTER = Object.fromEntries(Object.entries(CHIP).map(([k, v]) => [v, k]));
export const CONSENT_LABEL = { marketing: 'Marketing', networking: 'Networking', ai_matchmaking: 'AI matchmaking', lead_sharing: 'Exhibitor lead sharing' };
const CONSENT_FORM_LABEL = { marketing: 'Marketing communications', networking: 'Networking visibility', ai_matchmaking: 'AI matchmaking', lead_sharing: 'Exhibitor lead sharing' };
const SOURCE = { registration_form: 'Registration form', mobile_app: 'Mobile app', web: 'Web', admin: 'Admin' };
const FORM_STATUS = { draft: 'Draft', published: 'Published', archived: 'Archived' };
const FORM_STATUS_FILTER = { Draft: 'draft', Published: 'published', Archived: 'archived' };

// ── attendees ────────────────────────────────────────────────────────────────────────────────────────
const adaptRow = (r) => ({
  id: r.userId,
  name: r.name,
  email: r.email,
  pass: tx(r.pass?.name) || '–',
  ticket: r.ticket ? TICKET[r.ticket.status] || humanize(r.ticket.status) : 'No ticket',
  checkedIn: r.checkedIn ? `Yes · ${fmtTime(r.checkedInAt)}` : r.ticket?.status === 'active' ? 'No' : '–',
  consents: r.consentChips || [],
  registered: fmtDay(r.registeredAt),
});

async function listAttendees({ q, pass, ticket, consent, page = 1, pageSize = 10 } = {}) {
  const { items, meta } = await httpList(adminPath('/attendees'), {
    query: {
      q: q?.trim() || undefined, page, pageSize,
      passTypeId: pass && pass !== 'All' ? pass : undefined,
      ticketStatus: TICKET_FILTER[ticket],
      consent: CHIP_FILTER[consent],
    },
  });
  return { rows: items.map(adaptRow), total: meta?.total ?? items.length };
}

const attendeeTotal = async () => (await httpList(adminPath('/attendees'), { query: { pageSize: 1 } })).meta?.total;

async function passOptions() {
  const rows = await http(adminPath('/passes'));
  return rows.map((p) => ({ value: p.id, label: tx(p.name) }));
}

function changeLine(c) {
  const what = humanize(c.action.split('.').pop());
  const bits = [c.actor ? `${c.actor} ${what.toLowerCase()}` : what];
  if (c.reason) bits.push(`reason: ${c.reason}`);
  bits.push(fmtDay(c.at));
  return bits.join(' · ');
}

async function getAttendee(id) {
  const d = await http(adminPath(`/attendees/${id}`));
  const p = d.profile;
  const pro = p.professional || {};
  const answers = p.answers || {};
  const tickets = d.tickets.map((t) => ({
    id: t.publicCode, ticketId: t.id, pass: tx(t.passName), status: TICKET[t.status] || humanize(t.status),
    order: t.orderNumber ? `#${t.orderNumber}` : '–', orderId: t.orderId, checkedInAt: t.checkedInAt,
  }));
  const best = d.tickets.find((t) => t.status === 'checked_in') || d.tickets.find((t) => t.status === 'active') || d.tickets[0];
  const ticket = best ? TICKET[best.status] || humanize(best.status) : 'No ticket';
  const checked = d.tickets.find((t) => t.checkedInAt);
  const interests = pro.interests || answers.interests || [];
  return {
    id: d.userId,
    name: p.fullName,
    email: p.email,
    emailVerified: p.emailVerified,
    phone: p.phone || '',
    headline: p.headline || '',
    company: pro.company || answers.company || '–',
    role: pro.jobTitle || humanize(answers.job_title) || '–',
    interests: Array.isArray(interests) && interests.length ? interests.map(humanize).join(', ') : '–',
    languageCode: p.preferredLanguage,
    language: p.preferredLanguage === 'ar' ? 'Arabic' : 'English',
    communication: p.emailVerified ? 'Email (verified)' : 'Email',
    ticket,
    summary: [
      best ? `${tx(best.passName)} pass · ticket ${ticket.toLowerCase()}${checked ? ` · checked in ${fmtDayTime(checked.checkedInAt)}` : ''}` : 'No ticket yet',
      d.registration ? `registered ${fmtDay(d.registration.registeredAt)}` : null,
    ].filter(Boolean).join(' · '),
    consentStates: d.consents.map((c) => ({
      id: c.purpose, purpose: CONSENT_LABEL[c.purpose] || humanize(c.purpose), granted: c.granted,
      since: c.since ? fmtDate(c.since) : '–', source: c.source ? SOURCE[c.source] || humanize(c.source) : '–',
    })),
    tickets,
    changes: d.recentChanges.map((c) => ({ id: c.id, text: changeLine(c) })),
  };
}

/** RG-007 correction: reason is mandatory; only changed fields are sent (never consents). */
async function correctAttendee(id, { reason, fullName, phone, headline, preferredLanguage, company }, before) {
  const body = { reason: reason.trim() };
  if (fullName.trim() !== before.name) body.fullName = fullName.trim();
  if ((phone || '') !== (before.phone || '')) body.phone = phone.trim() || null;
  if ((headline || '') !== (before.headline || '')) body.headline = headline.trim() || null;
  if (preferredLanguage !== before.languageCode) body.preferredLanguage = preferredLanguage;
  if (company.trim() !== (before.company === '–' ? '' : before.company)) body.answers = { company: company.trim() };
  if (Object.keys(body).length === 1) return null; // nothing changed
  await http(adminPath(`/attendees/${id}`), { method: 'PATCH', body });
  return getAttendee(id);
}

export const attendeesApi = {
  list: source({ mock: attendeesMock, api: listAttendees }),
  count: source({ mock: () => ATTENDEE_TOTAL, api: attendeeTotal }),
  passOptions: source({ mock: () => ['Business', 'Standard', 'Investor', 'Visitor', 'Exhibitor', 'Engage'].map((v) => ({ value: v, label: v })), api: passOptions }),
  get: source({ mock: attendeeDetailMock, api: getAttendee }),
  // GAP: the mock keeps no correction state; the real call returns the refreshed attendee.
  correct: source({ mock: () => null, api: correctAttendee }),
  export: source({ mock: () => ({ queued: true }), api: () => http(adminPath('/exports'), { method: 'POST', body: { kind: 'attendees' } }) }),
};

// ── registration forms ───────────────────────────────────────────────────────────────────────────────
export const FIELD_TYPES = {
  'Short text': 'short_text', 'Long text': 'long_text', Email: 'email', 'Single choice': 'single_choice', 'Multiple choice': 'multi_choice',
  'Interests (tags)': 'interests', Phone: 'phone', Date: 'date', Number: 'number', Country: 'country', URL: 'url',
};
const TYPE_LABEL = Object.fromEntries(Object.entries(FIELD_TYPES).map(([k, v]) => [v, k]));

const slug = (s, max = 40) => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, max);
const bil = (en, ar) => {
  const o = {};
  if (en && en.trim()) o.en = en.trim();
  if (ar && ar.trim()) o.ar = ar.trim();
  return o;
};

function adaptFormField(f) {
  return {
    id: f.id, key: f.key, section: f.section, label: tx(f.label), labelAr: f.label?.ar || '', type: TYPE_LABEL[f.type] || 'Short text',
    required: f.required, rule: f.dataPurpose ? `Used for ${humanize(f.dataPurpose).toLowerCase()}` : '',
    options: (f.options || []).map((o) => tx(o.label) || o.value).join(', '), optionsRaw: f.options || [],
    helpText: f.helpText || {}, rules: f.rules || {}, dataPurpose: f.dataPurpose || null,
  };
}
function adaptFormConsent(c) {
  const purpose = tx(c.purposeText).trim();
  return {
    id: c.id || c.purpose, key: c.purpose, name: CONSENT_FORM_LABEL[c.purpose] || humanize(c.purpose), purpose,
    note: purpose ? `${c.required ? 'Required' : 'Optional'} · ${tx(c.text)}` : 'Add purpose text',
    text: c.text || {}, purposeText: c.purposeText || {}, required: c.required,
  };
}
const adaptForm = (f) => ({
  id: f.id, name: f.name, status: FORM_STATUS[f.status] || humanize(f.status), version: f.version, passTypeIds: f.passTypeIds || [],
  unpublished: !!f.hasUnpublishedChanges,
  fields: f.fields.map(adaptFormField), consents: f.consents.map(adaptFormConsent),
});

/** Page form → backend body. Keys of existing fields are kept; new ones are derived from the label and made unique. */
function formBody(form) {
  const used = new Set(form.fields.filter((f) => f.key).map((f) => f.key));
  const fields = form.fields.map((f, i) => {
    let key = f.key;
    if (!key) {
      let base = slug(f.label) || 'field';
      if (!/^[a-z]/.test(base)) base = `f_${base}`;
      key = base;
      for (let n = 2; used.has(key); n += 1) key = `${base}_${n}`;
      used.add(key);
    }
    const choice = ['Single choice', 'Multiple choice'].includes(f.type);
    const labels = choice ? f.options.split(',').map((o) => o.trim()).filter(Boolean) : [];
    const options = labels.map((l) => {
      const old = (f.optionsRaw || []).find((o) => tx(o.label) === l);
      return old || { value: slug(l, 80) || l.slice(0, 80), label: { en: l } };
    });
    return {
      section: f.section || 'about_you', key, type: FIELD_TYPES[f.type] || 'short_text', label: bil(f.label, f.labelAr), helpText: f.helpText || {},
      required: !!f.required, rules: f.rules || {}, options, dataPurpose: f.dataPurpose || null, sortOrder: i,
    };
  });
  const consents = form.consents.map((c, i) => ({ purpose: c.key, text: c.text, purposeText: bil(c.purpose, c.purposeText?.ar), required: !!c.required, sortOrder: i }));
  return { name: form.name.trim() || 'Untitled form', passTypeIds: form.passTypeIds || [], fields, consents };
}

async function listForms({ q, status } = {}) {
  const rows = await http(adminPath('/forms'), { query: { q: q?.trim() || undefined, status: FORM_STATUS_FILTER[status] } });
  return rows.map((f) => ({
    id: f.id, name: f.name,
    passes: f.usedByPasses.length ? f.usedByPasses.map((p) => tx(p.name)).join(', ') : 'All passes',
    fields: f.fieldCount, consents: f.consentCount, submissions: f.submissions.toLocaleString('en-US'),
    status: FORM_STATUS[f.status] || humanize(f.status),
    edited: f.lastEditor?.name ? `${f.lastEditor.name} · ${ago(f.updatedAt)}` : ago(f.updatedAt),
  }));
}

const BLANK_FORM = { id: 'form-new', name: 'Untitled form', status: 'Draft', version: 0, passTypeIds: [], fields: [], consents: [], unpublished: false };

async function getForm(id) {
  if (id === 'form-new') return BLANK_FORM;
  return adaptForm(await http(adminPath(`/forms/${id}`)));
}

/** Save the working copy (create when new). Returns the adapted form. */
async function saveForm(id, form) {
  const body = formBody(form);
  const saved = id === 'form-new'
    ? await http(adminPath('/forms'), { method: 'POST', body })
    : await http(adminPath(`/forms/${id}`), { method: 'PATCH', body });
  return adaptForm(saved);
}

/** Publish = save the working copy, then publish it (the backend creates version n+1 and a snapshot). */
async function publishForm(id, form) {
  const saved = await saveForm(id, form);
  return adaptForm(await http(adminPath(`/forms/${saved.id}/publish`), { method: 'POST' }));
}

export const formsApi = {
  list: source({ mock: ({ q = '', status } = {}) => formsMock.filter((f) => f.name.toLowerCase().includes(q.trim().toLowerCase()) && (!status || f.status === status)), api: listForms }),
  get: source({ mock: formDetailMock, api: getForm }),
  save: source({ mock: (id, form) => ({ ...form, id: id === 'form-new' ? 'form-main' : id }), api: saveForm }),
  publish: source({
    mock: (id, form) => ({ ...form, id: id === 'form-new' ? 'form-main' : id, status: 'Published', version: (form.version || 0) + 1 }),
    api: publishForm,
  }),
};
