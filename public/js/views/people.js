// @ts-check
// People and access (S-4): who can do what, where. Invite by email, change a role or the locations, remove access
// (immediate). Nobody changes their own access; privileged roles must sign in with MFA.
import { nm } from '../i18n.js';
import { icon } from '../icons.js';
import { A, api, closeDrawer, date, drawer, esc, head, pill, table, toast } from '../core.js';

const ROLE = /** @type {Record<string, [string, string]>} */ ({ ceo: ['Executive', 'تنفيذي'], cost_controller: ['Cost controller', 'مراقب التكاليف'], procurement: ['Procurement', 'المشتريات'], warehouse: ['Warehouse', 'المستودع'], branch_manager: ['Branch manager', 'مدير فرع'], receiver: ['Receiver', 'مستلم'], driver: ['Driver', 'سائق'], kitchen: ['Central kitchen', 'المطبخ المركزي'], admin: ['Administrator', 'مسؤول النظام'] });
const roleLabel = (/** @type {string|null} */ r) => (r ? A(...(ROLE[r] || [r, r])) : '—');

/** @param {HTMLElement} main */
export async function peopleView(main) {
  const j = await api('/api/users');
  const locLabel = (/** @type {string[]} */ ls) => (!ls?.length ? '—' : ls.includes('*') ? A('All locations', 'كل المواقع') : ls.map((id) => nm(j.locations.find((/** @type {any} */ l) => l.id === id)) || id).join(', '));
  main.innerHTML = head(A('People & access', 'الأشخاص والصلاحيات'), A('Sign-in is your company’s identity provider. Here you invite people, change a role or locations, or remove access; changes apply on the next request.', 'الدخول عبر مزوّد الهوية في شركتك. هنا تدعو الأشخاص وتغيّر الدور أو المواقع أو تزيل الوصول؛ تسري التغييرات في الطلب التالي.'),
    `<button id="pp-invite" type="button">${icon('people')}<span>${A('Invite by email', 'دعوة بالبريد')}</span></button>`) + `
    <div class="check blue small">${icon('shield')} ${A('Multi-factor sign-in is required for', 'التحقق متعدد العوامل مطلوب لـ')}: ${j.mfa_roles.map(roleLabel).map(esc).join(', ') || A('nobody (turned off)', 'لا أحد (متوقف)')}.</div>
    <div class="card" id="pp-list" style="margin-top:14px"></div>`;
  table(/** @type {HTMLElement} */ (main.querySelector('#pp-list')), {
    id: 'people', rows: j.people.map((/** @type {any} */ p) => ({ ...p, role_label: roleLabel(p.effective_role), where: locLabel(p.effective_locations) })),
    cols: [{ key: 'name', label: A('Name', 'الاسم'), html: (p) => `${esc(p.name || p.email || p.user_id)}${p.user_id === j.me ? ` ${pill(A('you', 'أنت'))}` : ''}` }, { key: 'email', label: A('Email', 'البريد') },
      { key: 'role_label', label: A('Role', 'الدور') }, { key: 'where', label: A('Locations', 'المواقع') },
      { key: 'active', label: A('Access', 'الوصول'), html: (p) => (p.active ? pill(A('active', 'فعّال'), 'good') : pill(A('removed', 'أُزيل'), 'bad')) },
      { key: 'mfa', label: 'MFA', html: (p) => (p.mfa ? pill(A('used', 'مستخدم'), 'good') : '—') }, { key: 'source', label: A('Source', 'المصدر'), hidden: true }, { key: 'last_seen', label: A('Last seen', 'آخر ظهور'), html: (p) => date(p.last_seen) }],
    actions: (p) => (p.user_id === j.me ? '' : `<button class="small ghost" data-person="${esc(p.user_id)}" type="button">${A('Change', 'تغيير')}</button>`),
    onRender: (box) => box.querySelectorAll('[data-person]').forEach((/** @type {any} */ b) => b.addEventListener('click', () => edit(j.people.find((/** @type {any} */ p) => p.user_id === b.dataset.person)))),
  });
  main.querySelector('#pp-invite')?.addEventListener('click', () => edit(null));

  /** @param {any} p */
  function edit(p) {
    const locs = p?.effective_locations || [];
    drawer(`<h2>${p ? esc(p.name || p.email || p.user_id) : A('Invite a person', 'دعوة شخص')}</h2>
      ${p ? '' : `<label>${A('Email (as in your company directory)', 'البريد (كما في دليل الشركة)')} <input id="pe-email" type="email" required></label>`}
      <label>${A('Role', 'الدور')} <select id="pe-role">${j.roles.map((/** @type {string} */ r) => `<option value="${r}" ${r === p?.effective_role ? 'selected' : ''}>${esc(roleLabel(r))}</option>`).join('')}</select></label>
      <fieldset><legend>${A('Locations', 'المواقع')}</legend><label><input type="checkbox" data-loc="*" ${locs.includes('*') ? 'checked' : ''}> ${A('All locations', 'كل المواقع')}</label>
        ${j.locations.map((/** @type {any} */ l) => `<label><input type="checkbox" data-loc="${l.id}" ${locs.includes(l.id) ? 'checked' : ''}> ${esc(nm(l))}</label>`).join('')}</fieldset>
      ${p ? `<label><input type="checkbox" id="pe-active" ${p.active ? 'checked' : ''}> ${A('Has access', 'لديه وصول')}</label>` : ''}
      <div class="row" style="margin-top:12px"><button id="pe-save" type="button">${A('Save', 'حفظ')}</button><span class="small muted">${A('Kept in the audit trail.', 'يُحفظ في سجل التدقيق.')}</span></div>`);
    const body = /** @type {HTMLElement} */ (document.querySelector('#drawer-body'));
    body.querySelector('#pe-save')?.addEventListener('click', async () => {
      const chosen = [...body.querySelectorAll('[data-loc]')].filter((x) => /** @type {HTMLInputElement} */ (x).checked).map((x) => /** @type {HTMLElement} */ (x).dataset.loc);
      const payload = { ...(p ? { user_id: p.user_id } : { email: /** @type {HTMLInputElement} */ (body.querySelector('#pe-email')).value }), role: /** @type {HTMLSelectElement} */ (body.querySelector('#pe-role')).value,
        locations: chosen.includes('*') ? ['*'] : chosen, active: p ? /** @type {HTMLInputElement} */ (body.querySelector('#pe-active')).checked : true };
      try { await api('/api/users', { body: payload }); toast(A('Saved. It applies on their next request.', 'حُفظ. يسري في طلبهم التالي.')); closeDrawer(); peopleView(main); } catch (e) { toast(/** @type {Error} */ (e).message, 'error'); }
    });
  }
}
