'use client';

/**
 * Promotion sales control room (owner review 2026-12-06). Commercial terms for
 * the property-promotion line: open or close registration, set package periods
 * and prices, grant free campaigns, manage campaign status, and read the effect
 * measured from events the platform already records. No projections here.
 */
import { useState } from 'react';
import { PageHeader, StatusBadge, fmtVnd } from './BosPrimitives';
import type {
  PromotionConfig,
  StaySponsorshipInfo,
} from '@/modules/sponsorships';

interface CampaignRow {
  campaign: StaySponsorshipInfo;
  metrics: { stayViews: number; bookings: number };
}

export function PromotionSalesClient({
  initialConfig,
  initialCampaigns,
  initialStays,
  initialCap,
}: {
  initialConfig: PromotionConfig;
  initialCampaigns: CampaignRow[];
  initialStays: { stayId: string; titleEn: string; titleVi: string; hostName: string }[];
  initialCap: { running: number; liveStays: number; slotsAvailable: number };
}) {
  const [config, setConfig] = useState<PromotionConfig>(initialConfig);
  const [campaigns, setCampaigns] = useState(initialCampaigns);
  const [stays] = useState(initialStays);
  const [cap, setCap] = useState(initialCap);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [grantStayId, setGrantStayId] = useState(initialStays[0]?.stayId ?? '');
  const [grantDays, setGrantDays] = useState(initialConfig.packages[0]?.days ?? 7);

  async function refresh() {
    const res = await fetch('/api/admin/promotions');
    const json = await res.json().catch(() => null);
    if (res.ok && json) {
      setConfig(json.config as PromotionConfig);
      setCampaigns(json.campaigns as CampaignRow[]);
      setCap(json.cap as typeof cap);
    }
  }

  async function saveConfig(next: PromotionConfig, note: string) {
    setBusy(true);
    setMessage('');
    const res = await fetch('/api/admin/promotions', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(next),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      setMessage(json?.error?.message ?? 'Could not save the promotion config.');
      setBusy(false);
      return;
    }
    setConfig(json.config as PromotionConfig);
    setMessage(note);
    setBusy(false);
  }

  async function grant() {
    if (!grantStayId) return;
    setBusy(true);
    setMessage('');
    const res = await fetch('/api/admin/promotions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stayId: grantStayId, days: grantDays }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      setMessage(json?.error?.message ?? 'Could not grant the campaign.');
      setBusy(false);
      return;
    }
    setMessage('Free campaign granted. It is running from now.');
    await refresh();
    setBusy(false);
  }

  async function cancel(id: string) {
    setBusy(true);
    setMessage('');
    const res = await fetch(`/api/admin/promotions/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'cancelled' }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      setMessage(json?.error?.message ?? 'Could not cancel the campaign.');
      setBusy(false);
      return;
    }
    setMessage('Campaign cancelled.');
    await refresh();
    setBusy(false);
  }

  function patchPackage(index: number, field: 'days' | 'priceVnd', value: number) {
    const packages = config.packages.map((p, i) =>
      i === index ? { ...p, [field]: Number.isFinite(value) ? value : 0 } : p
    );
    setConfig({ ...config, packages });
  }

  return (
    <div>
      <PageHeader
        title="Promotion Sales"
        subtitle={`Registration ${config.enabled ? 'open' : 'closed'} · ${cap.running} running campaign${cap.running === 1 ? '' : 's'} of ${cap.slotsAvailable + cap.running} slot(s) allowed across ${cap.liveStays} live listings`}
        actions={
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              saveConfig({ ...config, enabled: !config.enabled }, config.enabled ? 'Registration closed.' : 'Registration opened.')
            }
            className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-semibold ${
              config.enabled
                ? 'border border-[#E5DFD3] text-[#53635D]'
                : 'bg-[#164E3F] text-white'
            }`}
            data-testid="promotion-sales-toggle"
          >
            {config.enabled ? 'Close registration' : 'Open registration'}
          </button>
        }
      />

      <section className="mb-6 overflow-hidden rounded-lg border border-[#E5DFD3] bg-white">
        <div className="border-b border-[#E5DFD3] bg-[#FAF8F3] px-4 py-2.5 text-xs font-semibold text-[#17221E]">
          Packages
        </div>
        <div className="divide-y divide-[#E5DFD3]">
          {config.packages.map((pkg, i) => (
            <div key={i} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-[13px]">
              <label className="flex items-center gap-2 text-[#53635D]">
                Days
                <input
                  type="number"
                  min={1}
                  value={pkg.days}
                  disabled={busy}
                  onChange={(e) => patchPackage(i, 'days', Number(e.target.value))}
                  className="w-20 rounded-md border border-[#E5DFD3] px-2 py-1 text-[13px] tabular-nums"
                />
              </label>
              <label className="flex items-center gap-2 text-[#53635D]">
                Price (VND)
                <input
                  type="number"
                  min={0}
                  step={10000}
                  value={pkg.priceVnd}
                  disabled={busy}
                  onChange={(e) => patchPackage(i, 'priceVnd', Number(e.target.value))}
                  className="w-32 rounded-md border border-[#E5DFD3] px-2 py-1 text-[13px] tabular-nums"
                />
              </label>
              <span className="tabular-nums text-[#53635D]">
                {pkg.days > 0 ? `${fmtVnd(Math.round(pkg.priceVnd / pkg.days))}/day` : '—'}
              </span>
              <button
                type="button"
                disabled={busy || config.packages.length <= 1}
                onClick={() => setConfig({ ...config, packages: config.packages.filter((_, j) => j !== i) })}
                className="ml-auto text-xs text-[#8A3D14] disabled:opacity-40"
              >
                Remove
              </button>
            </div>
          ))}
        </div>
        <div className="flex items-center gap-3 border-t border-[#E5DFD3] px-4 py-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              setConfig({
                ...config,
                packages: [...config.packages, { days: 60, priceVnd: 0 }],
              })
            }
            className="text-xs font-semibold text-[#164E3F]"
          >
            Add package
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => saveConfig(config, 'Packages saved.')}
            className="ml-auto inline-flex h-8 items-center rounded-md bg-[#164E3F] px-3 text-xs font-semibold text-white"
            data-testid="promotion-save-packages"
          >
            Save packages
          </button>
        </div>
      </section>

      <section className="mb-6 overflow-hidden rounded-lg border border-[#E5DFD3] bg-white">
        <div className="border-b border-[#E5DFD3] bg-[#FAF8F3] px-4 py-2.5 text-xs font-semibold text-[#17221E]">
          Grant a free campaign
        </div>
        <div className="flex flex-wrap items-center gap-3 px-4 py-3 text-[13px]">
          <select
            value={grantStayId}
            disabled={busy}
            onChange={(e) => setGrantStayId(e.target.value)}
            className="max-w-xs rounded-md border border-[#E5DFD3] px-2 py-1.5"
          >
            {stays.length === 0 && <option value="">No live listing</option>}
            {stays.map((s) => (
              <option key={s.stayId} value={s.stayId}>
                {s.titleEn} · {s.hostName || 'host'}
              </option>
            ))}
          </select>
          <select
            value={grantDays}
            disabled={busy}
            onChange={(e) => setGrantDays(Number(e.target.value))}
            className="rounded-md border border-[#E5DFD3] px-2 py-1.5"
          >
            {config.packages.map((p) => (
              <option key={p.days} value={p.days}>
                {p.days} days
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={busy || !grantStayId}
            onClick={grant}
            className="inline-flex h-8 items-center rounded-md bg-[#164E3F] px-3 text-xs font-semibold text-white disabled:opacity-40"
            data-testid="promotion-grant-button"
          >
            Grant
          </button>
          <span className="text-xs text-[#53635D]">
            Granted campaigns cost nothing and run from the moment of the grant.
          </span>
        </div>
      </section>

      {message && <p className="mb-4 text-xs text-[#164E3F]">{message}</p>}

      <section className="overflow-hidden rounded-lg border border-[#E5DFD3] bg-white">
        <div className="border-b border-[#E5DFD3] bg-[#FAF8F3] px-4 py-2.5 text-xs font-semibold text-[#17221E]">
          Campaigns
        </div>
        {campaigns.length === 0 ? (
          <p className="px-4 py-6 text-[13px] text-[#53635D]">No campaign yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-[#E5DFD3] bg-[#FAF8F3] text-[11px] font-medium text-[#53635D]">
                <tr>
                  <th className="px-4 py-2.5">Stay</th>
                  <th className="px-4 py-2.5">Source</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Period</th>
                  <th className="px-4 py-2.5">Window</th>
                  <th className="px-4 py-2.5 text-right">Value</th>
                  <th className="px-4 py-2.5 text-right">Views</th>
                  <th className="px-4 py-2.5 text-right">Bookings</th>
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5DFD3]">
                {campaigns.map(({ campaign: c, metrics }) => (
                  <tr key={c.id} className="hover:bg-[#FAF8F3]/60">
                    <td className="px-4 py-2.5 text-[#17221E]">{c.stayTitleEn}</td>
                    <td className="px-4 py-2.5 text-xs text-[#53635D]">
                      {c.source === 'granted' ? 'Granted' : 'Paid'}
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge
                        label={c.status}
                        tone={c.status === 'active' ? 'emerald' : c.status === 'pending_payment' ? 'amber' : 'neutral'}
                      />
                    </td>
                    <td className="px-4 py-2.5 tabular-nums">{c.days} days</td>
                    <td className="px-4 py-2.5 text-xs tabular-nums text-[#53635D]">
                      {c.startsAt ? new Date(c.startsAt).toISOString().slice(0, 10) : 'not started'}
                      {c.endsAt ? ` → ${new Date(c.endsAt).toISOString().slice(0, 10)}` : ''}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">
                      {c.source === 'granted' ? '—' : fmtVnd(c.priceVnd)}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{metrics.stayViews}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{metrics.bookings}</td>
                    <td className="px-4 py-2.5 text-right">
                      {c.status === 'active' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => cancel(c.id)}
                          className="text-xs font-semibold text-[#8A3D14]"
                        >
                          Cancel now
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
