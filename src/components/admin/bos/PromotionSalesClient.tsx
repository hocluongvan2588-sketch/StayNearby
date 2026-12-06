'use client';

/**
 * Promotion sales control room (owner reviews 2026-12-06).
 *
 * Commercial terms of the property-promotion line, per advertising placement:
 * open or close sales, edit periods and prices, set the number of advertising
 * slots, scope a placement to cities, choose the rotation, grant free
 * campaigns, stop a running one, and read the effect measured from events the
 * platform already records. No projection and no invented figure.
 */
import { useState } from 'react';
import { PageHeader, StatusBadge, fmtVnd } from './BosPrimitives';
import type {
  PlacementDefinition,
  PromotionConfig,
  PromotionPlacementConfig,
  StaySponsorshipInfo,
} from '@/modules/sponsorships';

interface CampaignRow {
  campaign: StaySponsorshipInfo;
  metrics: { stayViews: number; bookings: number };
}

interface CityRow {
  slug: string;
  nameEn: string;
  nameVi: string;
  liveStays: number;
}

const PHASE_TONE: Record<string, 'emerald' | 'amber' | 'neutral'> = {
  running: 'emerald',
  scheduled: 'amber',
  awaiting_payment: 'amber',
  ended: 'neutral',
  cancelled: 'neutral',
};

export function PromotionSalesClient({
  initialConfig,
  initialCampaigns,
  initialStays,
  initialCap,
  initialCities,
  placements,
}: {
  initialConfig: PromotionConfig;
  initialCampaigns: CampaignRow[];
  initialStays: { stayId: string; titleEn: string; titleVi: string; hostName: string; destinationSlug: string }[];
  initialCap: {
    runningPaid: number;
    runningGranted: number;
    liveStays: number;
    slotsAvailable: number;
    doctrineCeiling: number;
    runningByPlacement: Record<string, number>;
  };
  initialCities: CityRow[];
  placements: PlacementDefinition[];
}) {
  const [config, setConfig] = useState<PromotionConfig>(initialConfig);
  const [campaigns, setCampaigns] = useState(initialCampaigns);
  const [stays] = useState(initialStays);
  const [cap, setCap] = useState(initialCap);
  const [cities] = useState(initialCities);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [grantStayId, setGrantStayId] = useState(initialStays[0]?.stayId ?? '');
  const [grantPlacement, setGrantPlacement] = useState(placements[0]?.key ?? 'homepage');
  const [grantStart, setGrantStart] = useState('');

  const grantPackages =
    config.placements.find((p) => p.key === grantPlacement)?.packages ?? [];
  const [grantDays, setGrantDays] = useState(grantPackages[0]?.days ?? 7);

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
      body: JSON.stringify({
        stayId: grantStayId,
        placement: grantPlacement,
        days: grantDays,
        scheduledStart: grantStart || null,
      }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      setMessage(json?.error?.message ?? 'Could not grant the campaign.');
      setBusy(false);
      return;
    }
    setMessage('Free campaign granted.');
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

  function patchPlacement(
    key: string,
    patch: Partial<PromotionPlacementConfig>
  ) {
    setConfig({
      ...config,
      placements: config.placements.map((p) => (p.key === key ? { ...p, ...patch } : p)),
    });
  }

  function patchPackage(key: string, index: number, field: 'days' | 'priceVnd', value: number) {
    const placement = config.placements.find((p) => p.key === key);
    if (!placement) return;
    patchPlacement(key, {
      packages: placement.packages.map((pkg, i) =>
        i === index ? { ...pkg, [field]: Number.isFinite(value) ? value : 0 } : pkg
      ),
    });
  }

  function toggleCity(key: string, slug: string) {
    const placement = config.placements.find((p) => p.key === key);
    if (!placement) return;
    const next = placement.cityScope.includes(slug)
      ? placement.cityScope.filter((c) => c !== slug)
      : [...placement.cityScope, slug];
    patchPlacement(key, { cityScope: next });
  }

  const placementLabel = (key: string) =>
    placements.find((p) => p.key === key)?.labelEn ?? key;

  return (
    <div>
      <PageHeader
        title="Promotion Sales"
        subtitle={`Sales ${config.enabled ? 'open' : 'closed'} · ${cap.runningPaid} paid and ${cap.runningGranted} granted campaign(s) holding a slot · ${cap.slotsAvailable} of ${cap.doctrineCeiling} paid slots free (one per four of ${cap.liveStays} live listings)`}
        actions={
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              saveConfig(
                { ...config, enabled: !config.enabled },
                config.enabled ? 'Sales closed.' : 'Sales opened.'
              )
            }
            className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-semibold ${
              config.enabled
                ? 'border border-[#E5DFD3] text-[#53635D]'
                : 'bg-[#164E3F] text-white'
            }`}
            data-testid="promotion-sales-toggle"
          >
            {config.enabled ? 'Close sales' : 'Open sales'}
          </button>
        }
      />

      <section className="mb-6 overflow-hidden rounded-lg border border-[#E5DFD3] bg-white">
        <div className="flex flex-wrap items-center gap-3 border-b border-[#E5DFD3] bg-[#FAF8F3] px-4 py-2.5 text-xs font-semibold text-[#17221E]">
          Advertising placements
          <label className="ml-auto flex items-center gap-2 font-normal text-[#53635D]">
            Concurrent campaigns sold
            <input
              type="number"
              min={0}
              max={cap.doctrineCeiling}
              value={config.maxConcurrentCampaigns}
              disabled={busy}
              onChange={(e) =>
                setConfig({
                  ...config,
                  maxConcurrentCampaigns: Number.isFinite(Number(e.target.value))
                    ? Math.max(0, Math.floor(Number(e.target.value)))
                    : 0,
                })
              }
              className="w-16 rounded-md border border-[#E5DFD3] px-2 py-1 text-xs tabular-nums"
            />
          </label>
        </div>

        <div className="divide-y divide-[#E5DFD3]">
          {config.placements.map((placement) => {
            const running = cap.runningByPlacement[placement.key] ?? 0;
            return (
              <div key={placement.key} className="px-4 py-4" data-testid={`placement-${placement.key}`}>
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                  <div className="min-w-[12rem]">
                    <p className="text-[13px] font-semibold text-[#17221E]">
                      {placementLabel(placement.key)}
                    </p>
                    <p className="text-xs text-[#53635D]">
                      {placements.find((p) => p.key === placement.key)?.whereEn}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => patchPlacement(placement.key, { enabled: !placement.enabled })}
                    className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-semibold ${
                      placement.enabled
                        ? 'bg-[#E7F1EC] text-[#164E3F]'
                        : 'border border-[#E5DFD3] text-[#53635D]'
                    }`}
                  >
                    {placement.enabled ? 'On sale' : 'Off'}
                  </button>
                  <label className="flex items-center gap-2 text-xs text-[#53635D]">
                    Slots
                    <input
                      type="number"
                      min={0}
                      max={50}
                      value={placement.slots}
                      disabled={busy}
                      onChange={(e) =>
                        patchPlacement(placement.key, {
                          slots: Number.isFinite(Number(e.target.value))
                            ? Math.max(0, Math.floor(Number(e.target.value)))
                            : 0,
                        })
                      }
                      className="w-16 rounded-md border border-[#E5DFD3] px-2 py-1 text-xs tabular-nums"
                    />
                  </label>
                  <label className="flex items-center gap-2 text-xs text-[#53635D]">
                    Rotation
                    <select
                      value={placement.rotation}
                      disabled={busy}
                      onChange={(e) =>
                        patchPlacement(placement.key, {
                          rotation: e.target.value === 'hourly' ? 'hourly' : 'daily',
                        })
                      }
                      className="rounded-md border border-[#E5DFD3] px-2 py-1 text-xs"
                    >
                      <option value="daily">Daily</option>
                      <option value="hourly">Hourly</option>
                    </select>
                  </label>
                  <span className="text-xs tabular-nums text-[#53635D]">
                    {running} / {placement.slots} slots in use, paid and granted together
                  </span>
                </div>

                <div className="mt-3 grid gap-4 lg:grid-cols-2">
                  <div>
                    <p className="mb-1 text-xs font-medium text-[#17221E]">Periods and prices</p>
                    <div className="divide-y divide-[#F0EBE1] rounded-md border border-[#E5DFD3]">
                      {placement.packages.map((pkg, i) => (
                        <div key={i} className="flex flex-wrap items-center gap-3 px-3 py-2 text-xs">
                          <label className="flex items-center gap-2 text-[#53635D]">
                            Days
                            <input
                              type="number"
                              min={1}
                              value={pkg.days}
                              disabled={busy}
                              onChange={(e) =>
                                patchPackage(placement.key, i, 'days', Number(e.target.value))
                              }
                              className="w-16 rounded-md border border-[#E5DFD3] px-2 py-1 tabular-nums"
                            />
                          </label>
                          <label className="flex items-center gap-2 text-[#53635D]">
                            Price
                            <input
                              type="number"
                              min={0}
                              step={10000}
                              value={pkg.priceVnd}
                              disabled={busy}
                              onChange={(e) =>
                                patchPackage(placement.key, i, 'priceVnd', Number(e.target.value))
                              }
                              className="w-28 rounded-md border border-[#E5DFD3] px-2 py-1 tabular-nums"
                            />
                          </label>
                          <span className="tabular-nums text-[#53635D]">
                            {pkg.days > 0 ? `${fmtVnd(Math.round(pkg.priceVnd / pkg.days))}/day` : '—'}
                          </span>
                          <button
                            type="button"
                            disabled={busy || placement.packages.length <= 1}
                            onClick={() =>
                              patchPlacement(placement.key, {
                                packages: placement.packages.filter((_, j) => j !== i),
                              })
                            }
                            className="ml-auto text-[#8A3D14] disabled:opacity-40"
                          >
                            Remove
                          </button>
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        patchPlacement(placement.key, {
                          packages: [...placement.packages, { days: 60, priceVnd: 0 }],
                        })
                      }
                      className="mt-2 text-xs font-semibold text-[#164E3F]"
                    >
                      Add period
                    </button>
                  </div>

                  <div>
                    <p className="mb-1 text-xs font-medium text-[#17221E]">
                      City scope{' '}
                      <span className="font-normal text-[#53635D]">
                        {placement.cityScope.length === 0
                          ? '(empty = every city)'
                          : `(${placement.cityScope.length} selected)`}
                      </span>
                    </p>
                    <div className="max-h-40 overflow-y-auto rounded-md border border-[#E5DFD3] p-2">
                      {cities.map((city) => (
                        <label
                          key={city.slug}
                          className="flex items-center gap-2 py-0.5 text-xs text-[#53635D]"
                        >
                          <input
                            type="checkbox"
                            checked={placement.cityScope.includes(city.slug)}
                            disabled={busy}
                            onChange={() => toggleCity(placement.key, city.slug)}
                          />
                          {city.nameEn}
                          <span className="tabular-nums">({city.liveStays} live)</span>
                        </label>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex items-center gap-3 border-t border-[#E5DFD3] px-4 py-2.5">
          <p className="text-xs text-[#53635D]">
            A placement ranks inside the recommended ordering only, after the filters, dates and
            availability the guest chose. Concurrent campaigns rotate, so no fixed position is sold.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => saveConfig(config, 'Placements saved.')}
            className="ml-auto inline-flex h-8 shrink-0 items-center rounded-md bg-[#164E3F] px-3 text-xs font-semibold text-white"
            data-testid="promotion-save-config"
          >
            Save placements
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
            value={grantPlacement}
            disabled={busy}
            onChange={(e) => {
              const key = e.target.value as typeof grantPlacement;
              setGrantPlacement(key);
              const next = config.placements.find((p) => p.key === key)?.packages ?? [];
              if (!next.some((p) => p.days === grantDays)) setGrantDays(next[0]?.days ?? 7);
            }}
            className="rounded-md border border-[#E5DFD3] px-2 py-1.5"
          >
            {config.placements.map((p) => (
              <option key={p.key} value={p.key}>
                {placementLabel(p.key)}
              </option>
            ))}
          </select>
          <select
            value={grantDays}
            disabled={busy}
            onChange={(e) => setGrantDays(Number(e.target.value))}
            className="rounded-md border border-[#E5DFD3] px-2 py-1.5"
          >
            {grantPackages.map((p) => (
              <option key={p.days} value={p.days}>
                {p.days} days
              </option>
            ))}
          </select>
          <label className="flex items-center gap-2 text-xs text-[#53635D]">
            Start
            <input
              type="date"
              value={grantStart}
              disabled={busy}
              onChange={(e) => setGrantStart(e.target.value)}
              className="rounded-md border border-[#E5DFD3] px-2 py-1 text-xs"
            />
          </label>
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
            Granted campaigns cost nothing and run from their start date.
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
            <table className="w-full min-w-[56rem] text-left text-[13px]">
              <thead className="border-b border-[#E5DFD3] bg-[#FAF8F3] text-[11px] font-medium text-[#53635D]">
                <tr>
                  <th className="px-4 py-2.5">Stay</th>
                  <th className="px-4 py-2.5">Placement</th>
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
                      {placementLabel(c.placement)}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-[#53635D]">
                      {c.source === 'granted' ? 'Granted' : 'Paid'}
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge label={c.phase} tone={PHASE_TONE[c.phase] ?? 'neutral'} />
                    </td>
                    <td className="px-4 py-2.5 tabular-nums">{c.days} days</td>
                    <td className="px-4 py-2.5 text-xs tabular-nums text-[#53635D]">
                      {c.startsAt
                        ? `${c.startsAt.slice(0, 10)} → ${c.endsAt ? c.endsAt.slice(0, 10) : ''}`
                        : c.scheduledStart
                          ? `planned ${c.scheduledStart}`
                          : 'not started'}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">
                      {c.source === 'granted' ? '—' : fmtVnd(c.priceVnd)}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{metrics.stayViews}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{metrics.bookings}</td>
                    <td className="px-4 py-2.5 text-right">
                      {(c.phase === 'running' || c.phase === 'scheduled') && (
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
