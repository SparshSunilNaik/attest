import { useEffect, useState, type ReactNode } from 'react';
import { api, ApiError } from '../lib/api.ts';
import { go, useLocalPref, useResource } from '../lib/hooks.ts';
import { fmtBytes, fmtDateTime } from '../lib/format.ts';
import type { AiStatus, ConnectionTest, KeyReport, ModelStatus, OpenRouterSettings, Workspace } from '../lib/types.ts';
import { Dialog, ErrorNote, Spinner, useAction, useToast } from '../components/ui.tsx';

type Section = 'ai' | 'local' | 'workspace' | 'backups';
const SECTIONS: { id: Section; label: string; hint: string }[] = [
  { id: 'ai', label: 'AI and privacy', hint: 'Provider, mode, key, limits' },
  { id: 'local', label: 'Local model', hint: 'Ollama on this computer' },
  { id: 'workspace', label: 'Workspace', hint: 'Reviewer, products, tiers' },
  { id: 'backups', label: 'Backups', hint: 'Create and verify' },
];

export function Settings({ workspace }: { workspace: Workspace | null }) {
  const [section, setSection] = useLocalPref<Section>('settings.section', 'ai');
  return (
    <div className="stack-on-narrow grid h-full grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] gap-3 p-3 md:grid-cols-[230px_minmax(0,1fr)]">
      <nav className="desk-panel p-2" aria-label="Settings sections">
        <h1 className="px-3 pb-2 pt-2 text-[15px] font-semibold">Settings</h1>
        <ul className="space-y-0.5">
          {SECTIONS.map((s) => (
            <li key={s.id}>
              <button aria-current={section === s.id ? 'page' : undefined} onClick={() => setSection(s.id)} className={`w-full rounded-[10px] px-3 py-2 text-left transition-colors ${section === s.id ? 'bg-desk-3 shadow-[inset_3px_0_var(--color-signal)]' : 'hover:bg-desk-3'}`}>
                <span className="block text-[13.5px] text-ink">{s.label}</span>
                <span className="block text-[11.5px] text-ink-3">{s.hint}</span>
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <section className="desk-panel pane p-5 lg:p-6" aria-label={SECTIONS.find((s) => s.id === section)!.label}>
        {section === 'ai' ? <AiSettings /> : section === 'local' ? <LocalModel /> : section === 'workspace' ? <WorkspaceSettings workspace={workspace} /> : <Backups />}
      </section>
    </div>
  );
}

function Card({ title, children, tone }: { title: string; children: ReactNode; tone?: 'warn' }) {
  return (
    <section className={`rounded-[14px] border p-4 ${tone === 'warn' ? 'border-review/45' : 'border-line'}`}>
      <h3 className="text-[13.5px] font-semibold text-ink">{title}</h3>
      <div className="mt-2 text-[13px] text-ink-2">{children}</div>
    </section>
  );
}

/* ----------------------------------------------------------------- AI and privacy */

function AiSettings() {
  const { data: ai, error } = useResource<AiStatus>('/ai/status');
  const { busy, run } = useAction();
  const [consentOpen, setConsentOpen] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const toast = useToast();
  const put = (body: Record<string, unknown>, ok = 'Settings saved.') => run('put', async () => {
    setErr(null);
    try { await api.put('/ai/settings', body); toast(ok); return true; }
    catch (e) { if (e instanceof ApiError && e.code === 'consent_required') { setConsentOpen(true); return false; } setErr(e); throw e; }
  });
  const putOr = (o: Partial<OpenRouterSettings>) => put({ openrouter: o });
  if (error) return <ErrorNote error={error} />;
  if (!ai) return <Spinner label="Loading AI settings…" />;
  const or = ai.openrouter;
  return (
    <div className="flex max-w-[980px] flex-col gap-4">
      <header>
        <h2 className="doc text-[24px] text-ink">AI and privacy</h2>
        <p className="mt-1 max-w-[72ch] text-[13.5px] text-ink-2">Attest works fully without AI. Import, search, evidence drafts, review and export never need a model. AI drafting is optional, and nothing leaves this computer unless you turn on Connected mode and confirm each request.</p>
      </header>
      {ai.halt && <HaltBanner halt={ai.halt} />}
      {ai.provider === 'openrouter' && <ConnectionTrack ai={ai} />}

      <div className="grid gap-3 lg:grid-cols-2">
        <Card title="Privacy mode">
          <div className="grid gap-2">
            {(['private', 'connected'] as const).map((m) => (
              <label key={m} className={`flex cursor-pointer gap-2.5 rounded-[10px] border p-2.5 ${ai.mode === m ? 'border-signal bg-desk-3 text-ink' : 'border-line'}`}>
                <input type="radio" name="mode" checked={ai.mode === m} disabled={busy === 'put' || (m === 'connected' && ai.provider !== 'openrouter')} onChange={() => void put({ mode: m }, m === 'private' ? 'Private mode: nothing leaves this computer.' : 'Connected mode enabled.')} />
                <span>
                  <b className="font-semibold text-ink">{m === 'private' ? 'Private' : 'Connected'}</b>
                  <span className="block text-[12.5px]">{m === 'private' ? 'No external requests of any kind. The default.' : 'Allows requests to OpenRouter that you preview and confirm one by one.'}</span>
                  {m === 'connected' && ai.provider !== 'openrouter' && <span className="block text-[12px] text-ink-3">Choose OpenRouter as the provider first.</span>}
                </span>
              </label>
            ))}
          </div>
        </Card>
        <Card title="Drafting provider">
          <div className="grid gap-2">
            {([['none', 'No AI', 'Draft from quoted evidence or write answers yourself.'], ['ollama', 'Local model (Ollama)', 'Runs on this computer. Nothing is sent anywhere.'], ['openrouter', 'OpenRouter', 'A remote service. Needs your API key and Connected mode.']] as const).map(([p, label, hint]) => (
              <label key={p} className={`flex cursor-pointer gap-2.5 rounded-[10px] border p-2.5 ${ai.provider === p ? 'border-signal bg-desk-3 text-ink' : 'border-line'}`}>
                <input type="radio" name="provider" checked={ai.provider === p} disabled={busy === 'put'} onChange={() => void put({ provider: p }, p === 'openrouter' ? 'OpenRouter selected. It stays inactive until Connected mode is on.' : 'Provider saved.')} />
                <span><b className="font-semibold text-ink">{label}</b><span className="block text-[12.5px]">{hint}</span></span>
              </label>
            ))}
          </div>
        </Card>
      </div>
      <ErrorNote error={err} />

      <p className={`rounded-[12px] border px-4 py-2.5 text-[13px] ${ai.ready.ok ? 'border-ok/40 text-ok' : 'border-line text-ink-2'}`} role="status">
        {ai.provider === 'none' ? 'AI drafting is off. Everything else works normally.' : ai.ready.ok ? `Ready: ${ai.provider === 'openrouter' ? `OpenRouter with ${or.model}` : 'local model'}. Every OpenRouter request is previewed before it is sent.` : `Not ready: ${ai.ready.reason}`}
      </p>

      {ai.provider === 'openrouter' && (
        <>
          <div className="grid gap-3 lg:grid-cols-2">
            <KeyCard ai={ai} />
            <ModelCard ai={ai} onSave={(model) => putOr({ model })} onSaveEmbed={(embedModel) => putOr({ embedModel })} />
          </div>
          <div className="grid gap-3 lg:grid-cols-2">
            <FreeOnlyCard ai={ai} onSave={putOr} />
            <Card title="What may be sent">
              <ul className="space-y-2">
                <Toggle checked={or.redactSecrets} onChange={(v) => putOr({ redactSecrets: v })} label="Redact detected secrets and personal data" hint="Keys, tokens, emails and similar are replaced before sending, and the preview shows where." />
                <Toggle checked={or.sendDocumentNames} onChange={(v) => putOr({ sendDocumentNames: v })} label="Include source document names" hint="Off: passages are labelled [1], [2]… only." />
                <Toggle checked={or.denyDataCollection} onChange={(v) => putOr({ denyDataCollection: v })} label="Only providers that do not collect data" hint="Asks OpenRouter to route only to providers that do not store or train on prompts." />
                <Toggle checked={or.zeroDataRetention} onChange={(v) => putOr({ zeroDataRetention: v })} label="Zero data retention only" hint="Asks OpenRouter to use only zero-retention endpoints." />
              </ul>
              <p className="mt-2 text-[12px] text-ink-3">Company and client names are never sent. Routing preferences are requests to OpenRouter; Attest cannot verify a provider’s practices.</p>
            </Card>
          </div>
          <div className="grid gap-3 lg:grid-cols-2">
            <ConnectionTestCard ai={ai} />
            <KeyReportCard ai={ai} />
          </div>
          <UsageCard ai={ai} />
          <Card title="When AI is not available">
            <p>Attest keeps working: draft from quoted evidence (no AI), search the knowledge vault, reuse approved answers from the library, or write the answer yourself. If no free model is available or a limit is reached, try again later. Attest never switches to another model or a paid option on its own.</p>
          </Card>
        </>
      )}

      <Card title="Consent record">
        {ai.consent.history.length === 0 ? <p>No consent has been given. Attest has not contacted any AI service.</p> : (
          <ul className="space-y-1 text-[12.5px]">{ai.consent.history.slice(0, 8).map((h, i) => <li key={i}>{fmtDateTime(h.at)}: {h.kind.replace(/_/g, ' ')} {h.granted ? 'granted' : 'withdrawn'} <span className="text-ink-3">({h.textVersion})</span></li>)}</ul>
        )}
      </Card>

      <Dialog open={consentOpen} onClose={() => setConsentOpen(false)} title="Turn on Connected mode"
        footer={<><button className="btn btn-primary" onClick={() => void put({ mode: 'connected', acceptConsentVersion: ai.consent.textVersion }, 'Connected mode enabled. Each request is still previewed.').then((r) => { if (r) setConsentOpen(false); })}>I understand. Turn on Connected mode</button><button className="btn btn-quiet" onClick={() => setConsentOpen(false)}>Stay private</button></>}>
        <div className="whitespace-pre-wrap text-[13.5px] leading-relaxed text-ink-2">{ai.consent.text}</div>
        <p className="mt-3 font-mono text-[11px] text-ink-3">Disclosure version {ai.consent.textVersion}</p>
      </Dialog>
    </div>
  );
}

/** The path to a working connection. Steps 1–3 configure; step 4 is the separate permission to send anything. */
function ConnectionTrack({ ai }: { ai: AiStatus }) {
  const fc = ai.freeCheck && ai.freeCheck.model === ai.openrouter.model ? ai.freeCheck : null;
  const modelState = !ai.openrouter.model ? 'todo' : !ai.openrouter.freeOnly ? 'warn' : fc ? (fc.eligible && fc.privacy?.compatible !== false ? 'ok' : 'bad') : 'todo';
  const steps: { n: number; title: string; value: string; state: 'ok' | 'todo' | 'warn' | 'bad' }[] = [
    { n: 1, title: 'Provider', value: 'OpenRouter', state: 'ok' },
    { n: 2, title: 'API key', value: ai.key.configured ? `${ai.key.masked} · ${ai.key.source === 'keychain' ? 'Keychain' : ai.key.source === 'environment' ? 'environment' : 'this session'}` : 'Not set', state: ai.key.configured ? 'ok' : 'todo' },
    { n: 3, title: 'Model', value: ai.openrouter.model ? `${ai.openrouter.model}${modelState === 'ok' ? ' · verified free' : modelState === 'bad' ? (fc && !fc.eligible ? ' · not free' : ' · no private endpoint') : modelState === 'warn' ? ' · free-only off' : ' · price not checked'}` : 'Not chosen', state: modelState },
    { n: 4, title: 'Permission to send', value: ai.mode === 'connected' ? 'Connected: you confirm each request' : 'Private: nothing is sent', state: ai.mode === 'connected' ? 'ok' : 'todo' },
  ];
  const tone = (st: string) => (st === 'ok' ? 'var(--color-ok)' : st === 'bad' ? 'var(--color-bad)' : st === 'warn' ? 'var(--color-review)' : 'var(--color-ink-3)');
  return (
    <section aria-label="Connection steps" className="rounded-[14px] border border-line p-3">
      <ol className="grid gap-2 md:grid-cols-4">
        {steps.map((st) => (
          <li key={st.n} className={`rounded-[10px] p-2.5 ${st.n === 4 ? 'border border-dashed border-line-2 md:ml-2' : 'bg-desk-3'}`}>
            <span className="flex items-center gap-2 text-[11.5px] text-ink-3"><span aria-hidden="true" className="inline-block h-2 w-2 rounded-full" style={{ background: tone(st.state) }} />{st.n}. {st.title}<span className="sr-only">: {st.state === 'ok' ? 'done' : st.state === 'todo' ? 'not done' : 'needs attention'}</span></span>
            <span className={`mt-1 block break-words text-ink ${st.n === 2 || st.n === 3 ? "font-mono text-[12px]" : "text-[13px]"}`}>{st.value}</span>
          </li>
        ))}
      </ol>
      <p className="mt-2 grid gap-2 text-[11.5px] text-ink-3 md:grid-cols-4"><span className="md:col-span-3">Steps 1 to 3 are configuration: nothing is sent while you set them up.</span><span className="md:ml-2">Step 4 is permission: it lets you send requests you have previewed.</span></p>
    </section>
  );
}

function HaltBanner({ halt }: { halt: NonNullable<AiStatus['halt']> }) {
  const { busy, run } = useAction();
  return (
    <div role="alert" className="rounded-[12px] border border-bad/60 bg-bad-bg px-4 py-3 text-[13px]">
      <p className="font-semibold text-bad">Remote requests are stopped</p>
      <p className="mt-1 text-ink-2">{halt.reason} Attest switched to Private mode on {fmtDateTime(halt.at)}. Check your OpenRouter activity page before continuing.</p>
      <button className="btn btn-sm mt-2" disabled={busy === 'clear'} onClick={() => void run('clear', () => api.post('/ai/halt/clear'), 'Requests can be sent again after you turn Connected mode back on.')}>I have checked. Allow requests again</button>
    </div>
  );
}

function FreeOnlyCard({ ai, onSave }: { ai: AiStatus; onSave: (o: Partial<OpenRouterSettings>) => void }) {
  const or = ai.openrouter;
  const { busy, run } = useAction();
  const fc = ai.freeCheck && ai.freeCheck.model === or.model ? ai.freeCheck : null;
  return (
    <Card title="Cost: free models only" tone={or.freeOnly ? undefined : 'warn'}>
      <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={or.freeOnly} onChange={(e) => onSave({ freeOnly: e.target.checked })} /><span><b className="text-ink">Free-only mode</b><span className="block text-[12.5px]">Before every request Attest re-checks OpenRouter's published prices for the exact model and every provider serving it, and sends nothing unless all are $0. A reported charge stops all requests.</span></span></label>
      {!or.freeOnly && <label className="mt-2 flex items-start gap-2"><input type="checkbox" className="mt-1" checked={or.allowPaid} onChange={(e) => onSave({ allowPaid: e.target.checked })} /><span><b className="text-ink">Allow paid models</b><span className="block text-[12.5px]">Requests may cost money. Unknown prices are still refused unless this is on.</span></span></label>}
      <div className="mt-3 rounded-[10px] bg-desk-3 p-2.5 text-[12.5px]" aria-live="polite">
        {!or.model ? <p className="text-ink-3">Choose a model to check its price.</p> : !fc ? <p className="text-ink-3">{or.model}: price not checked yet. It is checked automatically before the first request.</p> : (
          <>
            <p className={fc.eligible ? 'text-ok' : 'text-bad'}>{fc.eligible ? `Verified free: ${fc.endpoints.length} provider endpoint${fc.endpoints.length === 1 ? '' : 's'}, all $0` : `Not free: ${fc.reasons.slice(0, 2).join('; ')}`}</p>
            {fc.privacy?.zdrRequired && fc.privacy.compatible !== null && <p className={fc.privacy.compatible ? 'text-ink-2' : 'text-bad'}>{fc.privacy.compatible ? `Zero-data-retention endpoint available (${fc.privacy.zdrEndpoints?.map((z) => z.provider).join(', ')})` : 'No free endpoint is listed as zero data retention, which your settings require. Requests will be refused.'}</p>}
            <p className="text-ink-3">Checked {fmtDateTime(fc.checkedAt)}{fc.fresh === false ? ' · will be re-checked before the next request' : ''}</p>
          </>
        )}
        <button className="btn btn-sm mt-2" disabled={ai.mode !== 'connected' || !or.model || busy === 'fc'} onClick={() => void run('fc', () => api.post('/ai/free-check'), 'Prices checked.')}>Check prices now</button>
        {ai.mode !== 'connected' && <span className="ml-2 text-[11.5px] text-ink-3">Needs Connected mode (reads public prices only).</span>}
      </div>
      <details className="mt-3 rounded-[10px] border border-line px-3 py-2">
        <summary className="cursor-pointer text-[12.5px] text-ink-2">Advanced limits (requests per day {or.dailyRequestLimit}, timeouts, output size)</summary>
        <div className="mt-2 grid grid-cols-2 gap-2">
        <NumField label="Requests per day" value={or.dailyRequestLimit} onSave={(v) => onSave({ dailyRequestLimit: v })} />
        <NumField label="Max output tokens" value={or.maxOutputTokens} onSave={(v) => onSave({ maxOutputTokens: v })} />
        <NumField label="Evidence passages sent" value={or.maxEvidencePassages} onSave={(v) => onSave({ maxEvidencePassages: v })} />
        <NumField label="Timeout (seconds)" value={Math.round(or.timeoutMs / 1000)} onSave={(v) => onSave({ timeoutMs: v * 1000 })} />
        {!or.freeOnly && <NumField label="Session budget (USD)" value={or.sessionBudgetUsd} step={0.01} onSave={(v) => onSave({ sessionBudgetUsd: v })} />}
      </div>
      </details>
      <p className="mt-2 text-[12px] text-ink-3">Retries count toward the daily limit. These are checks on this computer; for a hard limit, give the OpenRouter key a credit limit on openrouter.ai.</p>
    </Card>
  );
}

function ConnectionTestCard({ ai }: { ai: AiStatus }) {
  const { busy, run } = useAction();
  const [res, setRes] = useState<ConnectionTest | null>(null);
  const { data: text } = useResource<{ system: string; user: string }>('/ai/test/text');
  return (
    <Card title="Test the connection">
      <p>Sends one request with fixed, fictional text. No workspace data is included.</p>
      {text && <blockquote className="mt-2 rounded-[8px] border-l-2 border-signal bg-desk-3 px-3 py-2 text-[12.5px] text-ink">{text.user}</blockquote>}
      <button className="btn btn-sm mt-2" disabled={!ai.ready.ok || busy === 'test'} onClick={() => void run('test', async () => { setRes(await api.post<ConnectionTest>('/ai/test')); })}>Send test request</button>
      {!ai.ready.ok && <span className="ml-2 text-[11.5px] text-ink-3">{ai.ready.reason}</span>}
      {res && (
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[12.5px]" aria-live="polite">
          <dt className="text-ink-3">Structured output</dt><dd className={res.schemaValid ? 'text-ok' : 'text-bad'}>{res.schemaValid ? 'valid' : 'invalid'}{res.correct ? ' · correct (7 days)' : res.schemaValid ? ' · wrong value' : ''}</dd>
          <dt className="text-ink-3">Model</dt><dd className="font-mono">{res.responseModel}</dd>
          <dt className="text-ink-3">Served by</dt><dd>{res.provider ?? 'not reported'}</dd>
          <dt className="text-ink-3">Time</dt><dd className="tnum">{(res.ms / 1000).toFixed(1)} s{res.attempts > 1 ? ` · ${res.attempts} attempts` : ''}</dd>
          <dt className="text-ink-3">Tokens</dt><dd className="tnum">{res.usage.promptTokens ?? '—'} in / {res.usage.completionTokens ?? '—'} out</dd>
          <dt className="text-ink-3">Reported cost</dt><dd className="tnum">{res.usage.costReported ? `$${(res.usage.costUsd ?? 0).toFixed(6)}` : 'not reported'}</dd>
        </dl>
      )}
    </Card>
  );
}

function KeyReportCard({ ai }: { ai: AiStatus }) {
  const { busy, run } = useAction();
  const [rep, setRep] = useState<KeyReport | null>(null);
  return (
    <Card title="OpenRouter's report for this key">
      <p>Asks OpenRouter for this key's credit limit, usage and free-model allowance. Nothing else is sent.</p>
      <button className="btn btn-sm mt-2" disabled={ai.mode !== 'connected' || !ai.key.configured || busy === 'kr'} onClick={() => void run('kr', async () => { setRep(await api.post<KeyReport>('/ai/key/status')); })}>Check key limits</button>
      {rep && (
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[12.5px] tnum" aria-live="polite">
          <dt className="text-ink-3">Credit limit</dt><dd>{rep.limit === null ? 'none set' : `$${rep.limit}`}{rep.limitRemaining !== null ? ` · $${rep.limitRemaining} left` : ''}</dd>
          <dt className="text-ink-3">Usage reported</dt><dd>{rep.usage === null ? '—' : `$${rep.usage}`}{rep.usageDaily !== null ? ` · today $${rep.usageDaily}` : ''}</dd>
          <dt className="text-ink-3">Free requests today</dt><dd>{rep.freeDaily.used ?? '—'} of {rep.freeDaily.limit ?? '—'}</dd>
          <dt className="text-ink-3">Free tier</dt><dd>{rep.isFreeTier === null ? '—' : rep.isFreeTier ? 'yes' : 'no'}</dd>
        </dl>
      )}
      {rep && rep.limit === null && <p className="mt-2 text-[12px] text-review">This key has no credit limit. Setting one on openrouter.ai is the strongest protection against unexpected charges.</p>}
      <p className="mt-2 text-[12px] text-ink-3">These are OpenRouter's figures, not your invoice. Check your OpenRouter account for billing.</p>
    </Card>
  );
}

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return <li><label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={checked} onChange={(e) => onChange(e.target.checked)} /><span><b className="font-semibold text-ink">{label}</b><span className="block text-[12.5px]">{hint}</span></span></label></li>;
}

function NumField({ label, value, step = 1, onSave }: { label: string; value: number; step?: number; onSave: (v: number) => void }) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  return (
    <label className="label">{label}
      <input className="field tnum mt-1 py-1.5" type="number" step={step} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => { if (Number(v) !== value && v !== '') onSave(Number(v)); }} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
    </label>
  );
}

function KeyCard({ ai }: { ai: AiStatus }) {
  const { busy, run } = useAction();
  const [key, setKey] = useState('');
  const [storage, setStorage] = useState<'session' | 'keychain'>(ai.openrouter.keyStorage);
  return (
    <Card title="OpenRouter API key">
      {ai.key.configured ? (
        <p>Key <span className="font-mono text-ink">{ai.key.masked}</span> from {ai.key.source === 'environment' ? 'the ATTEST_OPENROUTER_API_KEY environment variable' : ai.key.source === 'keychain' ? 'the macOS Keychain' : 'this session only (forgotten when Attest stops)'}.</p>
      ) : <p>No key is set. Attest does not need one unless you use OpenRouter.</p>}
      <form className="mt-3 flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void run('key', async () => { await api.post('/ai/key', { key, storage }); setKey(''); }, storage === 'keychain' ? 'Key saved in the macOS Keychain.' : 'Key kept for this session only.'); }}>
        <label className="label">New key<input className="field mt-1 font-mono" type="password" autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-or-…" /></label>
        <fieldset className="flex flex-wrap gap-3 text-[12.5px]">
          <legend className="sr-only">Where to keep the key</legend>
          <label className="flex items-center gap-1.5"><input type="radio" name="ks" checked={storage === 'session'} onChange={() => setStorage('session')} /> This session only</label>
          <label className="flex items-center gap-1.5"><input type="radio" name="ks" checked={storage === 'keychain'} onChange={() => setStorage('keychain')} /> macOS Keychain</label>
        </fieldset>
        <div className="flex gap-2">
          <button className="btn btn-primary btn-sm" disabled={!key.trim() || busy === 'key'}>Save key</button>
          {ai.key.configured && ai.key.source !== 'environment' && <button type="button" className="btn btn-danger btn-sm" disabled={busy === 'rm'} onClick={() => void run('rm', () => api.del('/ai/key'), 'Key removed.')}>Remove key</button>}
        </div>
      </form>
      <p className="mt-2 text-[12px] text-ink-3">The key is never shown again, never written to the database, logs, exports or backups, and never sent to the browser after saving.</p>
    </Card>
  );
}

function ModelCard({ ai, onSave, onSaveEmbed }: { ai: AiStatus; onSave: (model: string | null) => void; onSaveEmbed: (model: string | null) => void }) {
  const [embed, setEmbed] = useState(ai.openrouter.embedModel ?? '');
  useEffect(() => setEmbed(ai.openrouter.embedModel ?? ''), [ai.openrouter.embedModel]);
  const { busy, run } = useAction();
  const [model, setModel] = useState(ai.openrouter.model ?? '');
  const [q, setQ] = useState('');
  useEffect(() => setModel(ai.openrouter.model ?? ''), [ai.openrouter.model]);
  const { data: cat } = useResource<{ fetchedAt: string | null; total: number; models: { id: string; name: string | null }[] }>(ai.catalog.count ? `/ai/catalog?q=${encodeURIComponent(q)}` : null);
  const sel = ai.catalog.selected;
  return (
    <Card title="Model">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); onSave(model.trim() || null); }}>
        <label className="sr-only" htmlFor="or-model">Model ID</label>
        <input id="or-model" className="field font-mono text-[13px]" value={model} onChange={(e) => setModel(e.target.value)} placeholder="provider/model-name" autoComplete="off" spellCheck={false} />
        <button className="btn btn-sm">Save</button>
      </form>
      <p className="mt-1.5 text-[12px] text-ink-3">Enter an exact model ID. Automatic routers and aliases are refused so the model never changes silently.</p>
      {sel && <p className="mt-2 text-[12.5px]">{sel.name ?? sel.id}: {sel.free ? 'free' : sel.pricePromptPerM != null ? `$${sel.pricePromptPerM}/M input, $${sel.priceCompletionPerM}/M output` : 'price unknown'}{sel.contextLength ? ` · ${sel.contextLength.toLocaleString()} tokens context` : ''}{sel.structuredOutputs === false ? ' · no structured output' : ''}</p>}
      {ai.openrouter.model && !sel && <p className="mt-2 text-[12.5px] text-review">Price and capabilities unknown until the model list is fetched. Unknown-price models are refused unless paid models are allowed.</p>}
      <details className="mt-3">
        <summary className="cursor-pointer text-[12.5px] text-ink-2">Optional: semantic search with an embedding model</summary>
      <form className="mt-3 flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); onSaveEmbed(embed.trim() || null); }}>
        <label className="label flex-1">Embedding model for semantic search (optional)
          <input className="field mt-1 font-mono text-[13px]" value={embed} onChange={(e) => setEmbed(e.target.value)} placeholder="none" autoComplete="off" spellCheck={false} />
        </label>
        <button className="btn btn-sm mb-1">Save</button>
      </form>
      <p className="mt-1 text-[12px] text-ink-3">A remote index is built only when you start it from a workspace, after a separate consent.</p>
      </details>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button className="btn btn-sm" disabled={ai.mode !== 'connected' || busy === 'cat'} onClick={() => void run('cat', () => api.post('/ai/catalog/refresh'), 'Model list updated.')}>Fetch the model list</button>
        <span className="text-[12px] text-ink-3">{ai.mode !== 'connected' ? 'Needs Connected mode: it contacts openrouter.ai.' : ai.catalog.fetchedAt ? `${ai.catalog.count} models, fetched ${fmtDateTime(ai.catalog.fetchedAt)}` : 'Contacts openrouter.ai only when you press it.'}</span>
      </div>
      {cat && cat.total > 0 && (
        <div className="mt-2">
          <input className="field py-1 text-[12.5px]" placeholder="Filter the fetched list" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter models" />
          <ul className="pane mt-1.5 max-h-[150px] space-y-0.5 text-[12px]">{cat.models.map((m) => <li key={m.id}><button className="w-full truncate rounded-[6px] px-2 py-1 text-left font-mono hover:bg-desk-3" onClick={() => setModel(m.id)}>{m.id}</button></li>)}</ul>
        </div>
      )}
    </Card>
  );
}

function UsageCard({ ai }: { ai: AiStatus }) {
  const u = ai.usage;
  return (
    <Card title="Usage on this computer">
      <p className="tnum">This session: {u.sessionRequests} request{u.sessionRequests === 1 ? '' : 's'}, ${u.sessionUsd.toFixed(4)} reported{u.sessionUnknownCost ? `, ${u.sessionUnknownCost} with unknown cost` : ''}. Today: {u.todayRequests} of {ai.openrouter.dailyRequestLimit} requests.{u.reportedAllTime ? ` All time: ${u.reportedAllTime.requests} requests, $${u.reportedAllTime.usd.toFixed(4)} reported by OpenRouter.` : ''}</p>
      {u.recent.length > 0 ? (
        <table className="mt-2 w-full text-left text-[12px]">
          <thead className="text-ink-3"><tr><th className="py-1 font-medium">When</th><th className="font-medium">Model</th><th className="font-medium">Served by</th><th className="font-medium">Purpose</th><th className="font-medium">Result</th><th className="font-medium">Tokens</th><th className="font-medium">Cost</th></tr></thead>
          <tbody className="tnum">{u.recent.slice(0, 8).map((r, i) => <tr key={i} className="border-t border-line"><td className="py-1">{fmtDateTime(r.at)}</td><td className="font-mono">{r.model}</td><td>{r.provider_name ?? '—'}</td><td>{r.purpose}{r.attempt && r.attempt > 1 ? ` (attempt ${r.attempt})` : ''}</td><td className={r.status === 'ok' ? 'text-ok' : 'text-bad'}>{r.error_code ?? r.status}</td><td>{r.prompt_tokens ?? '—'} / {r.completion_tokens ?? '—'}</td><td>{r.cost_usd != null ? `$${r.cost_usd.toFixed(4)}` : '—'}{r.cost_estimated ? ' est.' : ''}</td></tr>)}</tbody>
        </table>
      ) : <p className="mt-1 text-ink-3">No requests have been made.</p>}
    </Card>
  );
}

/* ----------------------------------------------------------------- local model */

function LocalModel() {
  const { data: status, reload } = useResource<ModelStatus>('/model/status');
  const { run } = useAction();
  const chatModels = status?.models.filter((m) => !m.remote && !m.embedding) ?? [];
  const embedModels = status?.models.filter((m) => !m.remote && m.embedding) ?? [];
  const setModel = (body: Record<string, unknown>) => run('model', () => api.put('/model/settings', body), 'Model settings saved.');
  return (
    <div className="flex max-w-[760px] flex-col gap-4">
      <header>
        <h2 className="doc text-[24px] text-ink">Local model</h2>
        <p className="mt-1 text-[13.5px] text-ink-2">An optional model running in Ollama on this computer can draft answers. Attest never downloads or installs models, and hides cloud-proxied models because they would send documents away.</p>
      </header>
      {!status ? <Spinner label="Checking Ollama…" /> : (
        <Card title="Ollama">
          <p>{status.reachable ? `Running (version ${status.version}) at ${status.url}.` : status.error ?? 'Not reachable.'}</p>
          {status.reachable && !chatModels.length && <p className="mt-2 rounded-[10px] border border-review/40 bg-review-bg p-3 text-review">No local chat models are installed. Install one yourself with Ollama if you want local AI drafting. Attest will not download it for you.</p>}
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="label">Drafting model
              <select className="field mt-1" value={status.chatModel ?? ''} onChange={(e) => void setModel({ chatModel: e.target.value || null })} disabled={!chatModels.length && !status.chatModel}>
                <option value="">None: draft without AI</option>
                {status.chatModel && !chatModels.some((m) => m.name === status.chatModel) && <option value={status.chatModel}>{status.chatModel} (not installed)</option>}
                {chatModels.map((m) => <option key={m.name} value={m.name}>{m.name}{m.parameterSize ? ` · ${m.parameterSize}` : ''}{m.sizeBytes ? ` · ${fmtBytes(m.sizeBytes)}` : ''}</option>)}
              </select>
            </label>
            <label className="label">Embedding model for semantic search
              <select className="field mt-1" value={status.embeddingModel ?? ''} onChange={(e) => void setModel({ embedModel: e.target.value || null })}>
                <option value="">None</option>
                {embedModels.map((m) => <option key={m.name} value={m.name}>{m.name}</option>)}
              </select>
            </label>
          </div>
          <label className="mt-3 flex items-center gap-2"><input type="checkbox" checked={status.semanticEnabled} disabled={!status.embeddingModel} onChange={(e) => void setModel({ semanticEnabled: e.target.checked })} /> Combine keyword and semantic search</label>
          <button className="btn btn-sm mt-3" onClick={() => void reload()}>Check again</button>
        </Card>
      )}
    </div>
  );
}

/* ----------------------------------------------------------------- workspace */

function WorkspaceSettings({ workspace }: { workspace: Workspace | null }) {
  const { busy, run } = useAction();
  const split = (v: string) => v.split(',').map((p) => p.trim()).filter(Boolean);
  const init = () => ({ reviewer: workspace?.reviewerName ?? '', products: workspace?.products.join(', ') ?? '', tiers: workspace?.tiers.join(', ') ?? '', regions: (workspace?.regions ?? []).join(', ') });
  const [f, setF] = useState(init);
  useEffect(() => setF(init()), [workspace]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!workspace) return <p className="text-[13.5px] text-ink-2">Open a company workspace to change its reviewer, products, tiers and regions.</p>;
  return (
    <form className="flex max-w-[640px] flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void run('ws', () => api.patch(`/workspaces/${workspace.id}`, { reviewerName: f.reviewer, products: split(f.products), tiers: split(f.tiers), regions: split(f.regions) }), 'Workspace saved.'); }}>
      <h2 className="doc text-[24px] text-ink">{workspace.name}</h2>
      <label className="label">Reviewer name (recorded on approvals)<input className="field mt-1" value={f.reviewer} onChange={(e) => setF({ ...f, reviewer: e.target.value })} autoComplete="name" /></label>
      <label className="label">Products (comma-separated)<input className="field mt-1" value={f.products} onChange={(e) => setF({ ...f, products: e.target.value })} /></label>
      <label className="label">Plans or tiers (comma-separated)<input className="field mt-1" value={f.tiers} onChange={(e) => setF({ ...f, tiers: e.target.value })} /></label>
      <label className="label">Regions (comma-separated)<input className="field mt-1" value={f.regions} onChange={(e) => setF({ ...f, regions: e.target.value })} /></label>
      <p className="text-[12px] text-ink-3">Products, tiers and regions help Attest tell a real conflict from a difference in scope. Approvals in Attest are your company’s internal records, not external certification.</p>
      <button className="btn btn-primary self-start" disabled={busy === 'ws'}>Save workspace</button>
      <SemanticIndex ws={workspace} />
      <hr className="my-3 border-line" />
      <button type="button" className="btn btn-danger self-start" onClick={() => {
        if (confirm(`Permanently delete "${workspace.name}", its sources, questionnaires, answers and managed file copies? This cannot be undone. Make a backup first if unsure.`)) void run('del', async () => { await api.del(`/workspaces/${workspace.id}`); go({ area: 'home', ws: null }); }, 'Workspace deleted.');
      }}>Delete this workspace…</button>
    </form>
  );
}

interface EmbedStatus { index: { provider: 'ollama' | 'openrouter'; model: string; dims: number | null; status: 'building' | 'ready' | 'stale'; updatedAt: string } | null; embedded: number; total: number; local: string | null; remote: { model: string | null; allowed: boolean; reason: string | null }; consent: { granted: boolean; version: string; text: string } }

/** The workspace's optional semantic index: what it was built with, how complete it is, and explicit controls. */
function SemanticIndex({ ws }: { ws: Workspace }) {
  const [poll, setPoll] = useState(0);
  const { data: st } = useResource<EmbedStatus>(`/workspaces/${ws.id}/embeddings`, { poll });
  const { busy, run } = useAction();
  const [consent, setConsent] = useState(false);
  useEffect(() => { setPoll(st?.index?.status === 'building' ? 1500 : 0); }, [st?.index?.status]);
  if (!st) return null;
  const build = (provider: 'ollama' | 'openrouter', accept?: string) => run('build', () => api.post(`/workspaces/${ws.id}/embeddings/build`, { provider, ...(accept ? { acceptConsentVersion: accept } : {}) }), provider === 'ollama' ? 'Building the local semantic index.' : 'Building the remote semantic index.');
  const i = st.index;
  return (
    <section className="rounded-[14px] border border-line p-4 text-[13px] text-ink-2" aria-label="Semantic search index">
      <h3 className="text-[13.5px] font-semibold text-ink">Semantic search index (optional)</h3>
      <p className="mt-1">Keyword search always works. An index of meaning vectors can add related passages that use different words.</p>
      {i ? (
        <p className="mt-2">Built with <b className="text-ink">{i.provider === 'ollama' ? 'the local model' : 'OpenRouter'} {i.model}</b>{i.dims ? ` (${i.dims} dimensions)` : ''}: <span className="tnum">{st.embedded} of {st.total}</span> passages, {i.status === 'stale' ? <span className="text-review">out of date: new sources have not been sent</span> : i.status}.</p>
      ) : <p className="mt-2">No index. Nothing has been embedded.</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {(!i || i.provider === 'ollama') && <button className="btn btn-sm" disabled={!st.local || busy === 'build'} title={st.local ? undefined : 'Select a local embedding model under Local model first'} onClick={() => void build('ollama')}>{i ? 'Update local index' : 'Build with the local model'}</button>}
        {(!i || i.provider === 'openrouter') && <button className="btn btn-sm" disabled={!st.remote.model || busy === 'build'} title={st.remote.reason ?? undefined} onClick={() => (st.consent.granted ? void build('openrouter') : setConsent(true))}>{i ? 'Update remote index' : 'Build with OpenRouter…'}</button>}
        {i && <button className="btn btn-danger btn-sm" disabled={busy === 'del'} onClick={() => void run('del', () => api.del(`/workspaces/${ws.id}/embeddings`), 'Semantic index deleted.')}>Delete index</button>}
      </div>
      {!i && !st.local && !st.remote.model && <p className="mt-2 text-[12px] text-ink-3">To build one, choose a local embedding model under Local model, or set an OpenRouter embedding model under AI and privacy.</p>}
      {!st.remote.allowed && st.remote.model && <p className="mt-2 text-[12px] text-ink-3">OpenRouter: {st.remote.reason}</p>}
      <Dialog open={consent} onClose={() => setConsent(false)} title="Send passages for remote embedding?"
        footer={<><button className="btn btn-primary" onClick={() => void build('openrouter', st.consent.version).then(() => setConsent(false))}>I understand. Build the remote index</button><button className="btn btn-quiet" onClick={() => setConsent(false)}>Cancel</button></>}>
        <p className="text-[13.5px] leading-relaxed text-ink-2">{st.consent.text}</p>
        <p className="mt-2 text-[13px] text-ink-2">This workspace has <b className="tnum text-ink">{st.total}</b> indexed passages. Detected secrets are redacted first, and spending limits apply.</p>
        <p className="mt-3 font-mono text-[11px] text-ink-3">Disclosure version {st.consent.version}</p>
      </Dialog>
    </section>
  );
}

/* ----------------------------------------------------------------- backups */

function Backups() {
  const { data: backups } = useResource<{ name: string; size: number; createdAt: string }[]>('/backups');
  const { busy, run } = useAction();
  const [verify, setVerify] = useState<Record<string, { ok: boolean; problems: string[]; files: number; integrity: string }>>({});
  return (
    <div className="flex max-w-[760px] flex-col gap-4">
      <header>
        <h2 className="doc text-[24px] text-ink">Backups</h2>
        <p className="mt-1 text-[13.5px] text-ink-2">A backup is one ZIP with a consistent database snapshot, every managed source file and exports, plus SHA-256 checksums. API keys are never included. It contains private data: keep it somewhere safe. Restore with <span className="loc">pnpm backup restore &lt;file&gt; &lt;empty folder&gt;</span>.</p>
      </header>
      <button className="btn btn-primary self-start" disabled={busy === 'backup'} aria-busy={busy === 'backup'} onClick={() => void run('backup', () => api.post('/backups'), 'Backup created.')}>{busy === 'backup' ? 'Creating backup…' : 'Create backup now'}</button>
      <ul className="divide-y divide-line rounded-[14px] border border-line text-[13px]">
        {backups?.length === 0 && <li className="p-3 text-ink-3">No backups yet.</li>}
        {backups?.map((b) => (
          <li key={b.name} className="p-3">
            <div className="loc break-all">{b.name}</div>
            <div className="mt-0.5 flex items-center justify-between text-[12px] text-ink-3">
              <span>{fmtDateTime(b.createdAt)} · {fmtBytes(b.size)}</span>
              <button className="btn btn-quiet btn-sm" disabled={busy === 'v' + b.name} onClick={() => void run('v' + b.name, async () => { const r = await api.post<{ ok: boolean; problems: string[]; files: number; integrity: string }>('/backups/verify', { name: b.name }); setVerify((v) => ({ ...v, [b.name]: r })); })}>Verify</button>
            </div>
            {verify[b.name] && <p className={`mt-1 text-[12px] ${verify[b.name]!.ok ? 'text-ok' : 'text-bad'}`}>{verify[b.name]!.ok ? `Verified: ${verify[b.name]!.files} files match their checksums; database integrity ${verify[b.name]!.integrity}.` : verify[b.name]!.problems.join('; ')}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}
