import { Fragment, useState } from 'react'
import { ChevronRight, Download } from 'lucide-react'
import { useDailyActivity, useLogPeople, type ActivityPerson, type DailyCount, type DailyResponse } from '../../api/queries'
import { Avatar } from '../../components/Avatar'
import { currentLocale, t } from '../../lib/i18n'
import { LiveSwitch, PersonCard, today, useFreshIds, type LiveProps } from './LogsPage'

type Preset = '7' | '14' | '30' | 'month' | 'lastMonth'
const presets: Preset[] = ['7', '14', '30', 'month', 'lastMonth']

/** yyyy-MM-dd shifted by whole days (calendar arithmetic, no time zone involved). */
export function addDays(day: string, delta: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  const date = new Date(Date.UTC(y, m - 1, d + delta))
  return date.toISOString().slice(0, 10)
}

/** The range a quick button stands for; "to" = null follows today. */
export function presetRange(preset: Preset, now: string): { from: string; to: string | null } {
  const [y, m] = now.split('-').map(Number) as [number, number]
  const monthStart = (year: number, month: number) => new Date(Date.UTC(year, month - 1, 1)).toISOString().slice(0, 10)
  switch (preset) {
    case 'month':
      return { from: monthStart(y, m), to: null }
    case 'lastMonth':
      return { from: monthStart(y, m - 1), to: addDays(monthStart(y, m), -1) }
    default:
      return { from: addDays(now, -(Number(preset) - 1)), to: null }
  }
}

const numbers: (keyof Omit<DailyCount, 'userId'>)[] = ['created', 'updated', 'deleted', 'photos', 'logins', 'total']
const header = (key: string) => (key === 'total' ? t('log.totalShort') : t(`log.stat.${key}`))
const tones: Record<string, string> = { created: 'success', updated: 'warn', deleted: 'danger', photos: 'accent', logins: '', total: '' }

function dayTitle(day: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  return new Intl.DateTimeFormat(currentLocale(), { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, d)),
  )
}

const short = (day: string) => day.split('-').reverse().slice(0, 2).join('/')

export function DailyTab({ live, setLive, onOpenDay }: LiveProps & { onOpenDay: (date: string, userId: number | null) => void }) {
  const [preset, setPreset] = useState<Preset | null>('14')
  const [range, setRange] = useState<{ from: string; to: string | null }>(() => presetRange('14', today()))
  const [userId, setUserId] = useState<number | null>(null)
  const [hideQuiet, setHideQuiet] = useState(false)
  const now = today()
  const to = range.to ?? now
  const from = range.from <= to ? range.from : to
  const people = useLogPeople()
  const daily = useDailyActivity({ from, to, userId }, live && to === now)
  const data = daily.data
  const byId = new Map<number | null, ActivityPerson>((data?.people ?? []).map((person) => [person.userId, person]))
  const fresh = useFreshIds(
    data?.days.flatMap((day) => day.people.map((count) => `${day.date}|${count.userId}|${count.total}`)),
    (key) => key,
  )

  const pick = (next: Preset) => {
    setPreset(next)
    setRange(presetRange(next, now))
  }

  return (
    <div className="stack">
      <div className="panel log-filters">
        <label className="field compact">
          <span>{t('log.from')}</span>
          <input
            type="date"
            value={from}
            max={to}
            onChange={(e) => {
              if (!e.target.value) return
              setPreset(null)
              setRange({ from: e.target.value, to: range.to })
            }}
          />
        </label>
        <label className="field compact">
          <span>{t('log.to')}</span>
          <input
            type="date"
            value={to}
            max={now}
            onChange={(e) => {
              if (!e.target.value) return
              setPreset(null)
              setRange({ from: range.from, to: e.target.value === now ? null : e.target.value })
            }}
          />
        </label>
        <label className="field compact">
          <span>{t('log.person')}</span>
          <select value={userId ?? ''} onChange={(e) => setUserId(e.target.value ? Number(e.target.value) : null)}>
            <option value="">{t('log.everyone')}</option>
            {people.data?.map((account) => (
              <option key={account.id} value={account.id}>
                {account.displayName} ({account.userName})
              </option>
            ))}
          </select>
        </label>
        <LiveSwitch live={live} setLive={setLive} today={to === now} updatedAt={daily.dataUpdatedAt} fetching={daily.isFetching} />
        <div className="log-presets" role="group" aria-label={t('log.quickRange')}>
          {presets.map((entry) => (
            <button key={entry} type="button" className="chip" aria-pressed={preset === entry} onClick={() => pick(entry)}>
              {t(`log.preset.${entry}`)}
            </button>
          ))}
          <label className="log-check">
            <input type="checkbox" checked={hideQuiet} onChange={(e) => setHideQuiet(e.target.checked)} />
            {t('log.hideQuiet')}
          </label>
          <button type="button" className="button ghost" onClick={() => data && downloadCsv(data, byId)} disabled={!data}>
            <Download aria-hidden="true" />
            {t('log.exportCsv')}
          </button>
        </div>
      </div>

      {daily.isError && <p className="form-error">{daily.error.message}</p>}

      {data && data.people.length > 0 && (
        <div className="log-people">
          {data.people.map((person) => (
            <PersonCard
              key={person.userId ?? 'none'}
              person={person}
              span={`${short(data.from)} – ${short(data.to)}`}
              selected={userId !== null && person.userId === userId}
              onSelect={() => setUserId(userId === person.userId ? null : person.userId)}
            />
          ))}
        </div>
      )}

      {data && (
        <div className="panel">
          <h2 className="log-section-title">
            {t('log.dailyTitle', { from: short(data.from), to: short(data.to), days: data.days.length })}
          </h2>
          <div className="table-scroll">
            <table className="data-table compact log-daily">
              <thead>
                <tr>
                  <th>{t('log.day')}</th>
                  {numbers.map((key) => (
                    <th key={key} className="num">
                      {header(key)}
                    </th>
                  ))}
                  <th aria-label={t('log.openDay')} />
                </tr>
              </thead>
              <tbody>
                {data.days
                  .filter((day) => !hideQuiet || day.totals.total > 0)
                  .map((day) => (
                    <Fragment key={day.date}>
                      <tr className={`log-day${day.totals.total === 0 ? ' quiet' : ''}${day.date === now ? ' today' : ''}`}>
                        <th scope="rowgroup">
                          {dayTitle(day.date)}
                          {day.date === now && <span className="badge accent">{t('log.today')}</span>}
                        </th>
                        {numbers.map((key) => (
                          <td key={key} className={`num ${tones[key]}${day.totals[key] === 0 ? ' zero' : ''}`}>
                            {day.totals[key]}
                          </td>
                        ))}
                        <td>
                          {day.totals.total > 0 && (
                            <button type="button" className="button ghost small" onClick={() => onOpenDay(day.date, userId)}>
                              {t('log.openDay')}
                              <ChevronRight aria-hidden="true" />
                            </button>
                          )}
                        </td>
                      </tr>
                      {day.totals.total === 0 ? (
                        <tr className="log-person-row quiet">
                          <td colSpan={numbers.length + 2} className="muted">
                            {t('log.noActivityDay')}
                          </td>
                        </tr>
                      ) : (
                        day.people.map((count) => {
                          const person = byId.get(count.userId)
                          const name = person?.displayName ?? t('log.noAccount')
                          return (
                            <tr
                              key={`${day.date}-${count.userId}`}
                              className={`log-person-row${fresh.has(`${day.date}|${count.userId}|${count.total}`) ? ' log-fresh' : ''}`}
                            >
                              <td>
                                <span className="log-actor">
                                  <Avatar name={name} url={person?.avatarUrl ?? null} size={24} />
                                  <span>{name}</span>
                                </span>
                              </td>
                              {numbers.map((key) => (
                                <td key={key} className={`num ${tones[key]}${count[key] === 0 ? ' zero' : ''}`}>
                                  {count[key]}
                                </td>
                              ))}
                              <td>
                                <button type="button" className="button ghost small" onClick={() => onOpenDay(day.date, count.userId)}>
                                  {t('log.openDay')}
                                  <ChevronRight aria-hidden="true" />
                                </button>
                              </td>
                            </tr>
                          )
                        })
                      )}
                    </Fragment>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}

/** One row per person per day; opens in Excel (UTF-8 with BOM, so Vietnamese and Korean survive). */
export function dailyCsv(data: DailyResponse, byId: Map<number | null, ActivityPerson>): string {
  const head = [t('log.day'), t('log.person'), t('log.userName'), ...numbers.map(header)]
  const rows = data.days.flatMap((day) =>
    day.people.map((count) => {
      const person = byId.get(count.userId)
      return [day.date, person?.displayName ?? t('log.noAccount'), person?.userName ?? '', ...numbers.map((key) => String(count[key]))]
    }),
  )
  const cell = (value: string) => (/[",;\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value)
  return '﻿' + [head, ...rows].map((row) => row.map(cell).join(',')).join('\r\n')
}

function downloadCsv(data: DailyResponse, byId: Map<number | null, ActivityPerson>) {
  const url = URL.createObjectURL(new Blob([dailyCsv(data, byId)], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `nhat-ky-${data.from}_${data.to}.csv`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
