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
  CampaignMetrics,
  PlacementDefinition,
  PromotionConfig,
  PromotionPlacementConfig,
  StaySponsorshipInfo,
} from '@/modules/sponsorships';
import type { PlacementAdvertising } from '@/modules/ad-events';
// The period vocabulary comes from the client-safe module: importing the value
// from the advertising module would drag the database layer into the browser.
import { REPORT_RANGES, type ReportRange } from '@/lib/report-ranges';
import type { DeliveryAlert } from '@/modules/promotion-integrity';

interface CampaignRow {
  campaign: StaySponsorshipInfo;
  metrics: CampaignMetrics;
}

const RANGE_LABEL: Record<ReportRange, { vi: string; en: string }> = {
  '7d': { vi: '7 ngày', en: '7 days' },
  '30d': { vi: '30 ngày', en: '30 days' },
  '90d': { vi: '90 ngày', en: '90 days' },
  all: { vi: 'Toàn bộ', en: 'All time' },
};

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
  initialAdvertising,
  initialDeliveryAlerts,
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
  /**
   * Advertising totals per placement for each period, measured from the events
   * the storefront really sent. Computed on the server so the numbers here are
   * the platform's, not a client-side estimate.
   */
  initialAdvertising: Record<ReportRange, PlacementAdvertising[]>;
  /**
   * Paid campaigns that cannot be delivered on the placement bought, with the
   * observed cause. The check reports; it never pauses, extends or refunds a
   * campaign by itself.
   */
  initialDeliveryAlerts: DeliveryAlert[];
  placements: PlacementDefinition[];
}) {
  const [config, setConfig] = useState<PromotionConfig>(initialConfig);
  const [campaigns, setCampaigns] = useState(initialCampaigns);
  const [stays] = useState(initialStays);
  const [cap, setCap] = useState(initialCap);
  const [cities] = useState(initialCities);
  const [advertising, setAdvertising] = useState(initialAdvertising);
  const [range, setRange] = useState<ReportRange>('30d');
  const [deliveryAlerts, setDeliveryAlerts] = useState(initialDeliveryAlerts);
  const [auditing, setAuditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [grantStayId, setGrantStayId] = useState(initialStays[0]?.stayId ?? '');
  const [grantPlacement, setGrantPlacement] = useState(placements[0]?.key ?? 'homepage');
  const [grantStart, setGrantStart] = useState('');

  const grantPackages =
    config.placements.find((p) => p.key === grantPlacement)?.packages ?? [];
  const [grantDays, setGrantDays] = useState(grantPackages[0]?.days ?? 7);

  /** Runs the delivery check now instead of waiting for the daily job. */
  async function runDeliveryAudit() {
    setAuditing(true);
    setMessage('');
    try {
      const res = await fetch('/api/admin/promotions/audit', { method: 'POST' });
      const json = (await res.json().catch(() => null)) as {
        campaignsChecked?: number;
        alertsRaised?: unknown[];
        alertsResolved?: number;
        hostEmailsSent?: number;
        adminEmailsSent?: number;
        error?: string;
      } | null;
      if (!res.ok || !json || json.error) {
        setMessage(json?.error ?? `Delivery check failed (HTTP ${res.status}).`);
        return;
      }
      setMessage(
        `Delivery check: ${json.campaignsChecked ?? 0} running campaign(s) inspected, ` +
          `${(json.alertsRaised ?? []).length} not being delivered, ${json.alertsResolved ?? 0} resolved, ` +
          `${json.hostEmailsSent ?? 0} host and ${json.adminEmailsSent ?? 0} admin notice(s) sent.`
      );
      await refresh();
    } finally {
      setAuditing(false);
    }
  }

  async function refresh() {
    const res = await fetch('/api/admin/promotions');
    const json = await res.json().catch(() => null);
    if (json?.advertising) setAdvertising(json.advertising);
    if (Array.isArray(json?.deliveryAlerts)) setDeliveryAlerts(json.deliveryAlerts);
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
                  <label
                    className="flex items-center gap-2 text-xs text-[#53635D]"
                    title="How many of these slots one host may hold at the same time. Raising it is how the platform deliberately lets one host hold more of a placement."
                  >
                    Max / host
                    <input
                      type="number"
                      min={0}
                      max={50}
                      value={placement.maxPerHost}
                      disabled={busy}
                      data-testid={`max-per-host-${placement.key}`}
                      onChange={(e) =>
                        patchPlacement(placement.key, {
                          maxPerHost: Number.isFinite(Number(e.target.value))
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
        <div
          className="border-b border-[#E5DFD3] bg-[#FAF8F3] px-4 py-2.5 text-xs font-semibold text-[#17221E]"
          data-testid="delivery-panel"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>Campaigns that cannot be delivered</span>
            <button
              type="button"
              onClick={() => void runDeliveryAudit()}
              disabled={auditing || busy}
              data-testid="run-delivery-audit"
              className="rounded-md border border-[#E5DFD3] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#17221E] disabled:opacity-50"
            >
              {auditing ? 'Checking…' : 'Run delivery check'}
            </button>
          </div>
        </div>
        {deliveryAlerts.length === 0 ? (
          <p className="px-4 py-3 text-[13px] text-[#53635D]" data-testid="delivery-clear">
            Every running campaign can be delivered on the placement it was bought for. The check
            reports only: it never pauses, extends or refunds a campaign.
          </p>
        ) : (
          <ul className="divide-y divide-[#F0EBE1]" data-testid="delivery-alert-list">
            {deliveryAlerts.map((alert) => (
              <li key={alert.id} className="px-4 py-3 text-[13px]" data-testid={`delivery-${alert.cause}`}>
                <p className="font-semibold text-[#8A2B1E]">
                  {alert.cause} · {placements.find((p) => p.key === alert.placement)?.labelEn ?? alert.placement}
                </p>
                <p className="text-[#53635D]">{alert.detailEn}</p>
                <p className="mt-0.5 text-[11px] tabular-nums text-[#53635D]">
                  campaign {alert.sponsorshipId.slice(0, 8)} · listing status “{alert.stayStatus}” ·{' '}
                  {alert.rooms} room(s) · {alert.listedPackages} package(s) on sale · seen{' '}
                  {alert.occurrences}× · last {new Date(alert.lastSeenAt).toISOString().slice(0, 16)}{' '}
                  · host {alert.hostNotifiedAt ? 'notified' : 'not notified yet'}
                </p>
              </li>
            ))}
          </ul>
        )}

        <div
          className="border-b border-[#E5DFD3] bg-[#FAF8F3] px-4 py-2.5 text-xs font-semibold text-[#17221E]"
          data-testid="advertising-panel"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>Advertising by placement</span>
            <span className="flex items-center gap-1 font-normal">
              {REPORT_RANGES.map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setRange(key)}
                  data-testid={`ad-range-${key}`}
                  className={
                    range === key
                      ? 'rounded-md bg-[#17221E] px-2 py-1 text-[11px] text-white'
                      : 'rounded-md px-2 py-1 text-[11px] text-[#53635D] hover:bg-[#F0EBE1]'
                  }
                >
                  {RANGE_LABEL[key].en}
                </button>
              ))}
            </span>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[52rem] text-left text-[13px]" data-testid="advertising-table">
            <thead className="border-b border-[#E5DFD3] bg-[#FAF8F3] text-[11px] font-medium text-[#53635D]">
              <tr>
                <th className="px-4 py-2.5">Placement</th>
                <th className="px-4 py-2.5 text-right">Campaigns</th>
                <th className="px-4 py-2.5 text-right">Spend</th>
                <th className="px-4 py-2.5 text-right">Impressions</th>
                <th className="px-4 py-2.5 text-right">Ad clicks</th>
                <th className="px-4 py-2.5 text-right">CTR</th>
                <th className="px-4 py-2.5 text-right">Website clicks</th>
                <th className="px-4 py-2.5 text-right">Views from ad</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0EBE1]">
              {(advertising[range] ?? []).map((row) => (
                <tr key={row.placement} data-testid={`ad-row-${row.placement}`}>
                  <td className="px-4 py-2.5">
                    {placements.find((p) => p.key === row.placement)?.labelEn ?? row.placement}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{row.campaigns}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{fmtVnd(row.spendVnd)}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">
                    {adminFigure(row.impressions)}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums">
                    {adminFigure(row.adClicks)}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums">
                    {row.ctrPct === null ? adminFigure(null) : `${row.ctrPct}%`}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums">
                    {adminFigure(row.websiteClicks)}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums">
                    {adminFigure(row.attributedStayViews)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="px-4 py-2 text-[11px] text-[#53635D]">
            Counted from advertising events guests really sent, excluding staff, admin and host
            console traffic. A booking inside a campaign window is never counted as caused by it.
            &quot;Not recorded&quot; means the period started before measurement existed.
          </p>
        </div>

        <div className="border-b border-[#E5DFD3] bg-[#FAF8F3] px-4 py-2.5 text-xs font-semibold text-[#17221E]">
          Campaigns
        </div>
        {campaigns.length === 0 ? (
          <p className="px-4 py-6 text-[13px] text-[#53635D]">No campaign yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[86rem] text-left text-[13px]">
              <thead className="border-b border-[#E5DFD3] bg-[#FAF8F3] text-[11px] font-medium text-[#53635D]">
                <tr>
                  <th className="px-4 py-2.5">Stay</th>
                  <th className="px-4 py-2.5">Placement</th>
                  <th className="px-4 py-2.5">Source</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Period</th>
                  <th className="px-4 py-2.5">Window</th>
                  <th className="px-4 py-2.5 text-right">Value</th>
                  <th
                    className="px-4 py-2.5 text-right"
                    title="Sponsored cards really seen on a guest screen"
                  >
                    Impressions
                  </th>
                  <th className="px-4 py-2.5 text-right">Ad clicks</th>
                  <th className="px-4 py-2.5 text-right">CTR</th>
                  <th
                    className="px-4 py-2.5 text-right"
                    title="Clicks through to the host's own website"
                  >
                    Website
                  </th>
                  <th
                    className="px-4 py-2.5 text-right"
                    title="Detail views reached from the sponsored card"
                  >
                    Views from ad
                  </th>
                  <th
                    className="px-4 py-2.5 text-right"
                    title="Detail views with no advertisement behind them"
                  >
                    Organic views
                  </th>
                  <th className="px-4 py-2.5 text-right">All views</th>
                  <th
                    className="px-4 py-2.5 text-right"
                    title="Bookings inside the campaign window. Not attributed to the campaign."
                  >
                    Bookings
                  </th>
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
                    <td className="px-4 py-2.5 text-right tabular-nums">
                      {adminFigure(metrics.impressions)}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">
                      {adminFigure(metrics.adClicks)}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">
                      {metrics.ctrPct === null ? adminFigure(null) : `${metrics.ctrPct}%`}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">
                      {adminFigure(metrics.websiteClicks)}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">
                      {adminFigure(metrics.attributedStayViews)}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">
                      {metrics.organicStayViews}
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

/**
 * A measured figure, or the plain statement that there is none. Zero and
 * "not recorded" are different facts and never render the same way.
 */
function adminFigure(value: number | null | undefined) {
  if (typeof value === 'number') return value;
  return <span className="text-[11px] text-[#53635D]">Not recorded</span>;
}
