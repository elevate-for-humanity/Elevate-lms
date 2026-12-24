'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import type {
  HubBookingRecord,
  HubProviderRecord,
  HubRoomRecord,
  HubServiceRecord,
} from '@/lib/hub-operator/operations';
import { DataTable, Cell, PlainCell, EmptyState, formatDateTime, formatMoney, WEEKDAYS } from './OperatorUi';

const inputClass = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none';
const labelClass = 'block text-xs font-semibold uppercase tracking-wide text-slate-500';
const buttonClass = 'rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50';
const subtleButtonClass = 'rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-200 disabled:opacity-50';

async function send(url: string, method: string, body: unknown): Promise<void> {
  const response = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new Error(payload?.error || `Request failed (${response.status})`);
  }
}

function dollarsToCents(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const dollars = Number(trimmed);
  if (!Number.isFinite(dollars) || dollars < 0) throw new Error('Enter a valid dollar amount or leave it empty.');
  return Math.round(dollars * 100);
}

function centsToDollars(value: number | null): string {
  return value === null ? '' : (value / 100).toFixed(2);
}

function FormError({ error }: { error: string | null }) {
  if (!error) return null;
  return <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800">{error}</p>;
}

export function RoomsManager({ rooms, readOnly }: { rooms: HubRoomRecord[]; readOnly: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({ name: '', slug: '', description: '', capacity: '', amenities: '', photoUrl: '', hourly: '', daily: '', isActive: true, sortOrder: '0' });

  function beginEdit(room?: HubRoomRecord) {
    setError(null);
    setEditingId(room?.id ?? null);
    setForm(room ? {
      name: room.name,
      slug: room.slug,
      description: room.description ?? '',
      capacity: room.capacity?.toString() ?? '',
      amenities: room.amenities.join(', '),
      photoUrl: room.photoUrl ?? '',
      hourly: centsToDollars(room.hourlyRateCents),
      daily: centsToDollars(room.dailyRateCents),
      isActive: room.isActive,
      sortOrder: room.sortOrder.toString(),
    } : { name: '', slug: '', description: '', capacity: '', amenities: '', photoUrl: '', hourly: '', daily: '', isActive: true, sortOrder: '0' });
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      try {
        const payload = {
          name: form.name,
          slug: form.slug,
          description: form.description,
          capacity: form.capacity === '' ? null : Number(form.capacity),
          amenities: form.amenities,
          photoUrl: form.photoUrl,
          hourlyRateCents: dollarsToCents(form.hourly),
          dailyRateCents: dollarsToCents(form.daily),
          isActive: form.isActive,
          sortOrder: Number(form.sortOrder || 0),
        };
        await send(editingId ? `/api/admin/hub-operator/rooms/${editingId}` : '/api/admin/hub-operator/rooms', editingId ? 'PATCH' : 'POST', payload);
        beginEdit(undefined);
        router.refresh();
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : 'The room could not be saved.');
      }
    });
  }

  return (
    <div className="space-y-4">
      {!readOnly ? (
        <form onSubmit={submit} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 md:grid-cols-3">
          <p className="md:col-span-3 text-sm font-bold text-slate-900">{editingId ? 'Edit room' : 'Add a room'}</p>
          <label className={labelClass}>Name<input className={inputClass} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
          <label className={labelClass}>Slug<input className={inputClass} value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} placeholder="Generated from name" /></label>
          <label className={labelClass}>Capacity<input className={inputClass} type="number" min="1" value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} /></label>
          <label className={`${labelClass} md:col-span-2`}>Description<textarea className={inputClass} rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
          <label className={labelClass}>Photo URL<input className={inputClass} value={form.photoUrl} onChange={(e) => setForm({ ...form, photoUrl: e.target.value })} /></label>
          <label className={`${labelClass} md:col-span-2`}>Amenities, comma-separated<input className={inputClass} value={form.amenities} onChange={(e) => setForm({ ...form, amenities: e.target.value })} /></label>
          <label className={labelClass}>Sort order<input className={inputClass} type="number" value={form.sortOrder} onChange={(e) => setForm({ ...form, sortOrder: e.target.value })} /></label>
          <label className={labelClass}>Hourly rate ($)<input className={inputClass} type="number" min="0" step="0.01" value={form.hourly} onChange={(e) => setForm({ ...form, hourly: e.target.value })} /></label>
          <label className={labelClass}>Daily rate ($)<input className={inputClass} type="number" min="0" step="0.01" value={form.daily} onChange={(e) => setForm({ ...form, daily: e.target.value })} /></label>
          <label className="flex items-end gap-2 pb-2 text-sm font-medium text-slate-700"><input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> Active and bookable</label>
          <div className="md:col-span-3 flex flex-wrap items-center gap-2">
            <button className={buttonClass} disabled={pending}>{pending ? 'Saving…' : editingId ? 'Save room' : 'Add room'}</button>
            {editingId ? <button type="button" className={subtleButtonClass} onClick={() => beginEdit(undefined)}>Cancel edit</button> : null}
            <FormError error={error} />
          </div>
        </form>
      ) : null}

      {rooms.length ? (
        <DataTable headers={['Room', 'Capacity', 'Rates', 'Amenities', 'Status', ...(readOnly ? [] : ['Action'])]}>
          {rooms.map((room) => (
            <tr key={room.id}>
              <Cell sub={room.description || room.slug}>{room.name}</Cell>
              <PlainCell>{room.capacity ?? '—'}</PlainCell>
              <PlainCell>{formatMoney(room.hourlyRateCents)} / hour<br />{formatMoney(room.dailyRateCents)} / day</PlainCell>
              <PlainCell>{room.amenities.length ? room.amenities.join(', ') : '—'}</PlainCell>
              <PlainCell>{room.isActive ? 'Active' : 'Inactive'}</PlainCell>
              {!readOnly ? <PlainCell><button className={subtleButtonClass} onClick={() => beginEdit(room)}>Edit</button></PlainCell> : null}
            </tr>
          ))}
        </DataTable>
      ) : <EmptyState>No rooms are configured yet. Add the first room with its real name, rates, amenities and photo — nothing is pre-filled or invented.</EmptyState>}
    </div>
  );
}

export function ServicesManager({ services, readOnly }: { services: HubServiceRecord[]; readOnly: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({ name: '', slug: '', description: '', duration: '60', price: '', isActive: true, sortOrder: '0' });

  function beginEdit(service?: HubServiceRecord) {
    setError(null);
    setEditingId(service?.id ?? null);
    setForm(service ? {
      name: service.name,
      slug: service.slug,
      description: service.description ?? '',
      duration: service.durationMinutes.toString(),
      price: centsToDollars(service.priceCents),
      isActive: service.isActive,
      sortOrder: service.sortOrder.toString(),
    } : { name: '', slug: '', description: '', duration: '60', price: '', isActive: true, sortOrder: '0' });
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      try {
        await send(editingId ? `/api/admin/hub-operator/services/${editingId}` : '/api/admin/hub-operator/services', editingId ? 'PATCH' : 'POST', {
          name: form.name,
          slug: form.slug,
          description: form.description,
          durationMinutes: Number(form.duration),
          priceCents: dollarsToCents(form.price),
          isActive: form.isActive,
          sortOrder: Number(form.sortOrder || 0),
        });
        beginEdit(undefined);
        router.refresh();
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : 'The service could not be saved.');
      }
    });
  }

  return (
    <div className="space-y-4">
      {!readOnly ? (
        <form onSubmit={submit} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 md:grid-cols-3">
          <p className="md:col-span-3 text-sm font-bold text-slate-900">{editingId ? 'Edit service' : 'Add a service'}</p>
          <label className={labelClass}>Name<input className={inputClass} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
          <label className={labelClass}>Slug<input className={inputClass} value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} placeholder="Generated from name" /></label>
          <label className={labelClass}>Duration (minutes)<input className={inputClass} type="number" min="1" value={form.duration} onChange={(e) => setForm({ ...form, duration: e.target.value })} required /></label>
          <label className={`${labelClass} md:col-span-2`}>Description<textarea className={inputClass} rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
          <label className={labelClass}>Price ($)<input className={inputClass} type="number" min="0" step="0.01" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} /></label>
          <label className={labelClass}>Sort order<input className={inputClass} type="number" value={form.sortOrder} onChange={(e) => setForm({ ...form, sortOrder: e.target.value })} /></label>
          <label className="flex items-end gap-2 pb-2 text-sm font-medium text-slate-700"><input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> Active and bookable</label>
          <div className="md:col-span-3 flex flex-wrap items-center gap-2">
            <button className={buttonClass} disabled={pending}>{pending ? 'Saving…' : editingId ? 'Save service' : 'Add service'}</button>
            {editingId ? <button type="button" className={subtleButtonClass} onClick={() => beginEdit(undefined)}>Cancel edit</button> : null}
            <FormError error={error} />
          </div>
        </form>
      ) : null}

      {services.length ? (
        <DataTable headers={['Service', 'Duration', 'Price', 'Status', ...(readOnly ? [] : ['Action'])]}>
          {services.map((service) => (
            <tr key={service.id}>
              <Cell sub={service.description || service.slug}>{service.name}</Cell>
              <PlainCell>{service.durationMinutes} minutes</PlainCell>
              <PlainCell>{formatMoney(service.priceCents)}</PlainCell>
              <PlainCell>{service.isActive ? 'Active' : 'Inactive'}</PlainCell>
              {!readOnly ? <PlainCell><button className={subtleButtonClass} onClick={() => beginEdit(service)}>Edit</button></PlainCell> : null}
            </tr>
          ))}
        </DataTable>
      ) : <EmptyState>No services are configured yet. Add the first real service — including barber services — with its actual duration and price.</EmptyState>}
    </div>
  );
}

interface WindowForm { id?: string; weekday: string; startTime: string; endTime: string; isActive: boolean }

export function ProvidersManager({ providers, services, readOnly }: { providers: HubProviderRecord[]; services: HubServiceRecord[]; readOnly: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({ displayName: '', roleLabel: '', bio: '', photoUrl: '', isActive: true, sortOrder: '0' });
  const [serviceIds, setServiceIds] = useState<string[]>([]);
  const [windows, setWindows] = useState<WindowForm[]>([]);

  function beginEdit(provider?: HubProviderRecord) {
    setError(null);
    setEditingId(provider?.id ?? null);
    setForm(provider ? {
      displayName: provider.displayName,
      roleLabel: provider.roleLabel ?? '',
      bio: provider.bio ?? '',
      photoUrl: provider.photoUrl ?? '',
      isActive: provider.isActive,
      sortOrder: provider.sortOrder.toString(),
    } : { displayName: '', roleLabel: '', bio: '', photoUrl: '', isActive: true, sortOrder: '0' });
    setServiceIds(provider?.serviceIds ?? []);
    setWindows(provider?.windows.map((window) => ({ id: window.id, weekday: window.weekday.toString(), startTime: window.startTime, endTime: window.endTime, isActive: window.isActive })) ?? []);
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      try {
        await send(editingId ? `/api/admin/hub-operator/providers/${editingId}` : '/api/admin/hub-operator/providers', editingId ? 'PATCH' : 'POST', {
          ...form,
          sortOrder: Number(form.sortOrder || 0),
          serviceIds,
          windows: windows.map((window) => ({ ...window, weekday: Number(window.weekday) })),
        });
        beginEdit(undefined);
        router.refresh();
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : 'The provider could not be saved.');
      }
    });
  }

  return (
    <div className="space-y-4">
      {!readOnly ? (
        <form onSubmit={submit} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 md:grid-cols-3">
          <p className="md:col-span-3 text-sm font-bold text-slate-900">{editingId ? 'Edit provider' : 'Add a provider'}</p>
          <label className={labelClass}>Display name<input className={inputClass} value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} required /></label>
          <label className={labelClass}>Role label<input className={inputClass} value={form.roleLabel} onChange={(e) => setForm({ ...form, roleLabel: e.target.value })} /></label>
          <label className={labelClass}>Photo URL<input className={inputClass} value={form.photoUrl} onChange={(e) => setForm({ ...form, photoUrl: e.target.value })} /></label>
          <label className={`${labelClass} md:col-span-2`}>Bio<textarea className={inputClass} rows={2} value={form.bio} onChange={(e) => setForm({ ...form, bio: e.target.value })} /></label>
          <label className={labelClass}>Sort order<input className={inputClass} type="number" value={form.sortOrder} onChange={(e) => setForm({ ...form, sortOrder: e.target.value })} /></label>
          <fieldset className="md:col-span-3">
            <legend className={labelClass}>Services this provider offers</legend>
            <div className="mt-2 flex flex-wrap gap-3">
              {services.length ? services.map((service) => (
                <label key={service.id} className="flex items-center gap-2 text-sm text-slate-700">
                  <input type="checkbox" checked={serviceIds.includes(service.id)} onChange={(e) => setServiceIds(e.target.checked ? [...serviceIds, service.id] : serviceIds.filter((id) => id !== service.id))} />
                  {service.name}
                </label>
              )) : <span className="text-sm text-slate-500">Add a service first.</span>}
            </div>
          </fieldset>
          <fieldset className="md:col-span-3">
            <legend className={labelClass}>Weekly availability windows</legend>
            <p className="mt-1 text-xs leading-5 text-slate-500">The provider sets their own windows. No windows is a valid state — the provider simply offers no bookable times yet.</p>
            <div className="mt-2 space-y-2">
              {windows.map((window, index) => (
                <div key={index} className="flex flex-wrap items-end gap-2">
                  <label className={labelClass}>Day<select className={inputClass} value={window.weekday} onChange={(e) => setWindows(windows.map((item, i) => i === index ? { ...item, weekday: e.target.value } : item))}>{WEEKDAYS.map((day, dayIndex) => <option key={day} value={dayIndex}>{day}</option>)}</select></label>
                  <label className={labelClass}>Start<input className={inputClass} type="time" value={window.startTime} onChange={(e) => setWindows(windows.map((item, i) => i === index ? { ...item, startTime: e.target.value } : item))} required /></label>
                  <label className={labelClass}>End<input className={inputClass} type="time" value={window.endTime} onChange={(e) => setWindows(windows.map((item, i) => i === index ? { ...item, endTime: e.target.value } : item))} required /></label>
                  <label className="flex items-center gap-2 pb-2 text-sm text-slate-700"><input type="checkbox" checked={window.isActive} onChange={(e) => setWindows(windows.map((item, i) => i === index ? { ...item, isActive: e.target.checked } : item))} /> Active</label>
                  <button type="button" className={subtleButtonClass} onClick={() => setWindows(windows.filter((_, i) => i !== index))}>Remove</button>
                </div>
              ))}
            </div>
            <button type="button" className={`${subtleButtonClass} mt-2`} onClick={() => setWindows([...windows, { weekday: '1', startTime: '09:00', endTime: '17:00', isActive: true }])}>Add a window</button>
          </fieldset>
          <label className="flex items-end gap-2 pb-2 text-sm font-medium text-slate-700"><input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> Active provider</label>
          <div className="md:col-span-3 flex flex-wrap items-center gap-2">
            <button className={buttonClass} disabled={pending}>{pending ? 'Saving…' : editingId ? 'Save provider' : 'Add provider'}</button>
            {editingId ? <button type="button" className={subtleButtonClass} onClick={() => beginEdit(undefined)}>Cancel edit</button> : null}
            <FormError error={error} />
          </div>
        </form>
      ) : null}

      {providers.length ? (
        <DataTable headers={['Provider', 'Services', 'Availability', 'Status', ...(readOnly ? [] : ['Action'])]}>
          {providers.map((provider) => (
            <tr key={provider.id}>
              <Cell sub={provider.roleLabel || provider.bio || undefined}>{provider.displayName}</Cell>
              <PlainCell>{provider.serviceIds.length ? provider.serviceIds.map((id) => services.find((service) => service.id === id)?.name ?? 'Service').join(', ') : 'None selected'}</PlainCell>
              <PlainCell>{provider.windows.length ? provider.windows.map((window) => `${WEEKDAYS[window.weekday]} ${window.startTime}–${window.endTime}${window.isActive ? '' : ' (off)'}`).join('; ') : 'No windows set'}</PlainCell>
              <PlainCell>{provider.isActive ? 'Active' : 'Inactive'}</PlainCell>
              {!readOnly ? <PlainCell><button className={subtleButtonClass} onClick={() => beginEdit(provider)}>Edit</button></PlainCell> : null}
            </tr>
          ))}
        </DataTable>
      ) : <EmptyState>No providers are configured yet. Add the first provider, the services they offer, and the weekly windows they set for themselves.</EmptyState>}
    </div>
  );
}

function paidStatus(booking: HubBookingRecord): string {
  if (booking.status === 'confirmed') return booking.totalCents === 0 ? 'Confirmed — no payment required' : 'Confirmed / paid';
  if (booking.status === 'pending_payment') return 'Awaiting payment';
  if (booking.status === 'payment_failed') return 'Payment failed';
  return 'Cancelled';
}

export function BookingsManager({ bookings, readOnly }: { bookings: HubBookingRecord[]; readOnly: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState<'upcoming' | 'past' | 'all'>('upcoming');
  const now = Date.now();
  const visible = useMemo(() => bookings.filter((booking) => {
    if (filter === 'all') return true;
    const start = new Date(booking.startAt).getTime();
    return filter === 'upcoming' ? start >= now : start < now;
  }), [bookings, filter, now]);

  function act(booking: HubBookingRecord, action: 'confirm' | 'cancel') {
    setErrors((current) => ({ ...current, [booking.id]: '' }));
    startTransition(async () => {
      try {
        await send(`/api/admin/hub-operator/bookings/${booking.kind}/${booking.id}`, 'PATCH', { action });
        router.refresh();
      } catch (caught) {
        setErrors((current) => ({ ...current, [booking.id]: caught instanceof Error ? caught.message : 'The booking could not be updated.' }));
      }
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {(['upcoming', 'past', 'all'] as const).map((value) => (
          <button key={value} onClick={() => setFilter(value)} className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize ${filter === value ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'}`}>{value}</button>
        ))}
      </div>
      {visible.length ? (
        <DataTable headers={['When', 'Booking', 'Booker', 'Status', 'Total', ...(readOnly ? [] : ['Actions'])]}>
          {visible.map((booking) => (
            <tr key={`${booking.kind}-${booking.id}`}>
              <Cell sub={`Ends ${formatDateTime(booking.endAt)}`}>{formatDateTime(booking.startAt)}</Cell>
              <Cell sub={booking.secondaryLabel || undefined}>{booking.kind === 'room' ? `Room — ${booking.label}` : booking.label}</Cell>
              <Cell sub={`${booking.bookerEmail}${booking.bookerPhone ? ` · ${booking.bookerPhone}` : ''}`}>{booking.bookerName}</Cell>
              <PlainCell>{paidStatus(booking)}<br /><span className="text-xs text-slate-500">{booking.status.replace(/_/g, ' ')}</span></PlainCell>
              <PlainCell>{formatMoney(booking.totalCents)}</PlainCell>
              {!readOnly ? (
                <PlainCell>
                  <div className="flex flex-wrap gap-1.5">
                    {booking.status === 'pending_payment' ? <button className={subtleButtonClass} disabled={pending} onClick={() => act(booking, 'confirm')}>Confirm</button> : null}
                    {['pending_payment', 'confirmed'].includes(booking.status) ? <button className={subtleButtonClass} disabled={pending} onClick={() => act(booking, 'cancel')}>Cancel</button> : null}
                  </div>
                  {errors[booking.id] ? <p className="mt-1 text-xs text-red-700">{errors[booking.id]}</p> : null}
                </PlainCell>
              ) : null}
            </tr>
          ))}
        </DataTable>
      ) : <EmptyState>No {filter === 'all' ? '' : `${filter} `}bookings yet. Bookings appear here as soon as a visitor books a room or a service on the hub pages.</EmptyState>}
    </div>
  );
}
