// Interactive demonstration with prerecorded, fictional states. No network, no storage, no AI.
(() => {
  const SOURCES = {
    dps: { name: 'Data Processing Summary', authority: 'Approved policy', loc: '§ Return and deletion' },
    drp: { name: 'Data Retention Policy v3.0', authority: 'Approved policy', loc: '§ 2. Customer data' },
    isp: { name: 'Information Security Policy (ISP-001 v3.1)', authority: 'Approved policy', loc: 'p. 2 · § 5. Incident management' },
    deck: { name: 'Sales deck 2025', authority: 'Unreviewed', loc: 'slide 4' },
  };
  const QUESTIONS = [
    {
      id: 'B.3', text: 'How many days after contract termination is customer data deleted?',
      claims: [{ text: 'Customer data is deleted from production systems 90 days after contract termination', cite: 1, label: 'supported' }],
      extra: { text: 'We are ISO 27001 certified', label: 'unsupported' },
      evidence: [
        { src: 'dps', before: 'Customers can export their data at any time during the subscription. ', quote: 'Customer data is deleted from production systems 90 days after contract termination.', after: '' },
        { src: 'drp', before: '', quote: 'Customer data is deleted 90 days after contract termination.', after: ' During those 90 days customers may request an export of their data.' },
      ],
      verdict: [['Scope', 'Whole company: neither states a scope'], ['Value', '90 days, same value and unit'], ['Affirmation', 'Source says the same, not the opposite'], ['Commitment', 'Same commitment level']],
    },
    {
      id: 'B.4', text: 'Within how many hours will you notify us of a personal data breach?',
      conflict: true,
      claims: [{ text: 'Confirmation needed: our approved sources disagree, 48 hours in the Data Processing Summary and 72 hours in the Information Security Policy', cite: null, label: 'abstention' }],
      evidence: [
        { src: 'dps', before: '', quote: 'Velloran will notify the customer within 48 hours of confirming a personal data breach.', after: '' },
        { src: 'isp', before: 'Security incidents are triaged within 1 hour. ', quote: 'Affected customers are notified within 72 hours of a confirmed data breach.', after: '' },
      ],
      request: 'Sources disagree about breach notification time. Ask the security team which value is current, then update or retire the other document.',
    },
    {
      id: 'C.6', text: 'Do you hold a current SOC 2 Type II report?',
      claims: [{ text: 'Confirmation needed: no current, approved document states a SOC 2 Type II report', cite: null, label: 'abstention' }],
      evidence: [{ src: 'deck', before: '', quote: 'SOC 2 Type II certified.', after: ' Trusted by hundreds of teams.' }],
      lure: true,
      request: 'No current, approved document states SOC 2 status. Confirm it with the compliance team and add the approved source to the knowledge vault.',
    },
  ];
  const state = { q: 0, selected: 0, extra: false, approved: {}, confirmed: false };
  const $ = (id) => document.getElementById(id);
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  function claimsOf(q) { return state.extra && q.extra ? [...q.claims, { ...q.extra, cite: null }] : q.claims; }
  function isPlaceholder(q) { return claimsOf(q).every((c) => c.label === 'abstention'); }

  function renderList() {
    $('q-list').innerHTML = QUESTIONS.map((q, i) => {
      const st = state.approved[q.id] ? 'approved' : q.conflict ? 'conflict' : q.lure ? 'needs evidence' : 'draft';
      return `<li><button aria-current="${i === state.q}" data-q="${i}"><span class="ref">${q.id}</span><span class="qt">${esc(q.text)}</span><span class="st st-${st.replace(' ', '-')}">${st}</span></button></li>`;
    }).join('');
    const n = Object.keys(state.approved).length;
    $('progress').textContent = `${n} of ${QUESTIONS.length} approved`;
  }

  function renderDesk() {
    const q = QUESTIONS[state.q];
    $('q-ref').textContent = `${q.id} · Section B · Data protection`;
    $('q-text').textContent = q.text;
    const claims = claimsOf(q);
    $('answer').innerHTML = `<p class="rev">Revision ${state.extra ? 2 : 1} · quoted from evidence (no AI)</p><p class="answer-text">${claims.map((c, i) => {
      const mark = c.cite ? ` <sup>${c.cite}</sup>` : c.label === 'unsupported' ? ' <span class="nosrc">no source</span>' : '';
      return `<button class="claim claim-${c.label}" data-claim="${i}" aria-pressed="${i === state.selected}">${esc(c.text)}${mark}.</button>`;
    }).join(' ')}</p>`;
    const tools = [];
    if (q.extra) tools.push(`<button class="btn small" data-act="extra">${state.extra ? 'Remove the added sentence' : 'Add an unsupported sentence'}</button>`);
    $('tools').innerHTML = tools.join('');
    const blockers = claims.filter((c) => c.label === 'unsupported');
    let decide;
    if (state.approved[q.id]) decide = `<div class="seal on" role="img" aria-label="Approved: revision ${state.extra ? 2 : 1}"><span>Approved</span><small>rev ${state.extra ? 2 : 1}</small></div><p class="ok">Approved by the reviewer. Editing the answer would withdraw this approval.</p>`;
    else if (isPlaceholder(q)) decide = `<p class="note">This draft only asks for confirmation, so it cannot be approved. It goes to the team as a request instead.</p>`;
    else decide = `${blockers.length ? `<label class="confirm"><input type="checkbox" data-act="confirm" ${state.confirmed ? 'checked' : ''}> Confirm: “${esc(blockers[0].text)}” has no source. I accept responsibility for it.</label>` : ''}<button class="btn primary" data-act="approve" ${blockers.length && !state.confirmed ? 'disabled' : ''}>Approve revision ${state.extra ? 2 : 1}</button><p class="fine">Approval records who approved this exact wording and when. It does not establish that the answer is true.</p>`;
    $('decide').innerHTML = decide;
  }

  function renderBench() {
    const q = QUESTIONS[state.q];
    const c = claimsOf(q)[state.selected];
    let html = '';
    if (q.conflict) html += `<div class="conflict"><p class="tag-bad">Sources conflict</p><p>Two current, approved sources give different breach notification times for the same customers.</p></div>`;
    if (q.lure) html += `<div class="lure"><p class="tag-review">Not evidence</p><p>Only an unreviewed sales deck mentions this. Unreviewed material never proves a certification.</p></div>`;
    if (c && c.label === 'supported') html += `<div class="ladder" aria-label="Checks for the selected sentence">${q.verdict.map(([k, v]) => `<div class="rung"><b>✓ ${k}</b><span>${v}</span></div>`).join('')}</div>`;
    if (c && c.label === 'unsupported') html += `<div class="unsup"><p class="tag-bad">Not supported by the evidence</p><p>No cited passage states this certification. It must be confirmed or removed before approval.</p></div>`;
    if (q.request) html += `<div class="request"><p><b>What to ask for</b></p><p>${esc(q.request)}</p></div>`;
    html += q.evidence.map((e, i) => {
      const s = SOURCES[e.src];
      const target = c && c.cite === i + 1;
      return `<div class="ev ${target ? 'target' : ''}" data-ev="${i + 1}"><p class="ev-head"><span>${q.conflict || q.lure ? '' : `[${i + 1}] `}${esc(s.name)}</span><span class="auth ${s.authority === 'Unreviewed' ? 'weak' : ''}">${s.authority}</span></p><p class="ev-text">${esc(e.before)}<mark>${esc(e.quote)}</mark>${esc(e.after)}</p><p class="ev-loc">${esc(s.loc)}</p></div>`;
    }).join('');
    $('bench').innerHTML = html;
  }

  function drawThread() {
    const svg = $('thread'), path = $('thread-path');
    const q = QUESTIONS[state.q];
    const c = claimsOf(q)[state.selected];
    if (!c || !c.cite || innerWidth < 900) { path.setAttribute('d', ''); return; }
    const root = document.querySelector('[data-demo]').getBoundingClientRect();
    const from = document.querySelector(`[data-claim="${state.selected}"]`), to = document.querySelector(`[data-ev="${c.cite}"]`);
    if (!from || !to) return;
    const rects = [...from.getClientRects()];
    const a = rects[rects.length - 1], b = to.getBoundingClientRect();
    const x1 = a.right - root.left + 4, y1 = a.top - root.top + a.height * 0.6;
    const x2 = b.left - root.left, y2 = b.top - root.top + 26;
    const mx = (x1 + x2) / 2;
    svg.setAttribute('viewBox', `0 0 ${root.width} ${root.height}`);
    path.setAttribute('d', `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`);
    if (!reduced) { const len = path.getTotalLength(); path.style.strokeDasharray = `${len}`; path.style.strokeDashoffset = `${len}`; path.getBoundingClientRect(); path.style.transition = 'stroke-dashoffset .5s ease-out'; path.style.strokeDashoffset = '0'; }
  }

  function renderPackage() {
    $('package').innerHTML = `<p class="doc-meta">Velloran Software Ltd (fictional) · response to Brackenmoor Logistics (fictional)</p><h4>Security review</h4>${QUESTIONS.map((q) => {
      const ok = state.approved[q.id];
      const text = ok ? claimsOf(q).map((c) => `${c.text}${c.cite ? ` [${c.cite}]` : ''}.`).join(' ') : null;
      return `<div class="doc-q"><p class="doc-qt"><span>${q.id}</span> ${esc(q.text)}</p><p class="${ok ? 'doc-a' : 'doc-blank'}">${ok ? esc(text) : 'Left blank: not approved'}</p></div>`;
    }).join('')}`;
  }

  function render() { renderList(); renderDesk(); renderBench(); renderPackage(); requestAnimationFrame(drawThread); }

  document.addEventListener('click', (e) => {
    const t = e.target.closest('button, input');
    if (!t || !t.closest('.demo')) return;
    if (t.dataset.q !== undefined) { state.q = Number(t.dataset.q); state.selected = 0; state.extra = false; state.confirmed = false; render(); $('q-text').focus?.(); return; }
    if (t.dataset.claim !== undefined) { state.selected = Number(t.dataset.claim); render(); return; }
    const act = t.dataset.act;
    if (act === 'extra') { state.extra = !state.extra; state.selected = state.extra ? 1 : 0; state.confirmed = false; delete state.approved[QUESTIONS[state.q].id]; render(); }
    if (act === 'confirm') { state.confirmed = t.checked; renderDesk(); }
    if (act === 'approve') { state.approved[QUESTIONS[state.q].id] = true; render(); }
  });
  addEventListener('resize', () => requestAnimationFrame(drawThread));
  $('q-text').tabIndex = -1;
  render();
})();
