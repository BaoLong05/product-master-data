import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { Activity, ArrowRight, CalendarDays, Pause, Play, RefreshCw, ScrollText } from 'lucide-react'
import {
  useActivity,
  useSystemLog,
  useLogPeople,
  type ActivityCategory,
  type ActivityEvent,
  type ActivityPerson,
  type FieldChange,
  type LogLevelFilter,
} from '../../api/queries'
import { Avatar } from '../../components/Avatar'
import { Pagination } from '../../components/Pagination'
import { readStored, useDebouncedValue, writeStored } from '../../lib/hooks'
import { t } from '../../lib/i18n'
import { DailyTab } from './LogsDaily'

const zone = 'Asia/Bangkok'
const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
const timeFormat = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })

/** Today in the factory's time zone, as yyyy-MM-dd. */
export function today(): string {
  return dayFormat.format(new Date())
}

export function clock(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : timeFormat.format(date)
}

/** Text for a key, or the fallback when the key has no text. */
function tOr(key: string, fallback: string): string {
  const text = t(key)
  return text === key ? fallback : text
}

export const actionLabel = (action: string) => tOr(`log.action.${action}`, action)
export const fieldLabel = (field: string) => tOr(`col.${field}`, field)

function actionTone(action: string): string {
  if (action.endsWith('.deleted') || action === 'auth.login_failed' || action === 'products.reset') return 'danger'
  if (action.endsWith('.created') || action === 'import.committed') return 'success'
  if (action.endsWith('.updated') || action.startsWith('profile.') || action.endsWith('password_reset') || action.endsWith('password_changed')) return 'warn'
  if (action.startsWith('photo.')) return 'accent'
  return 'neutral'
}

const liveKey = 'logs.live.v1'

export type LiveProps = { live: boolean; setLive: (on: boolean) => void }

/** "● Trực tiếp · cập nhật 11:24:03": shows the page keeps asking, and lets it be paused. */
export function LiveSwitch({ live, setLive, today: isToday, updatedAt, fetching }: LiveProps & { today: boolean; updatedAt: number; fetching: boolean }) {
  const on = live && isToday
  return (
    <div className={`log-live${on ? ' on' : ''}`}>
      <button type="button" className="button ghost" aria-pressed={live} onClick={() => setLive(!live)} disabled={!isToday} title={isToday ? undefined : t('log.liveTodayOnly')}>
        {live ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
        {live ? t('log.livePause') : t('log.liveResume')}
      </button>
      <span className="log-live-state" role="status">
        <span className={`log-live-dot${on && fetching ? ' busy' : ''}`} aria-hidden="true" />
        {on ? t('log.live') : t('log.paused')}
        {updatedAt > 0 && <small className="muted"> · {t('log.updatedAt', { time: clock(new Date(updatedAt).toISOString()) })}</small>}
      </span>
    </div>
  )
}

/** Ids that were not in the previous answer, so new rows can light up for a moment. */
export function useFreshIds<T>(items: T[] | undefined, idOf: (item: T) => string | number): Set<string | number> {
  const seen = useRef<Set<string | number> | null>(null)
  const [fresh, setFresh] = useState<Set<string | number>>(new Set())
  useEffect(() => {
    if (!items) return
    const ids = items.map(idOf)
    if (seen.current) {
      const added = ids.filter((id) => !seen.current!.has(id))
      if (added.length > 0) setFresh(new Set(added))
    }
    seen.current = new Set(ids)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items])
  return fresh
}

const categories: ActivityCategory[] = ['all', 'products', 'photos', 'signin', 'accounts', 'settings', 'imports']

export function LogsPage() {
  const [tab, setTab] = useState<'activity' | 'daily' | 'system'>('activity')
  const [focus, setFocus] = useState<{ date: string | null; userId: number | null }>({ date: null, userId: null })
  const openDay = (date: string, userId: number | null) => {
    setFocus({ date, userId })
    setTab('activity')
  }
  const [live, setLiveState] = useState(() => readStored(liveKey, true, (value): value is boolean => typeof value === 'boolean'))
  const setLive = (on: boolean) => {
    setLiveState(on)
    writeStored(liveKey, on)
  }
  return (
    <section className="logs-page">
      <div className="page-head">
        <div>
          <h1 className="page-title">{t('admin.logs')}</h1>
          <p className="page-subtitle">{t('log.intro')}</p>
        </div>
        <div className="segmented" role="group" aria-label={t('admin.logs')}>
          <button type="button" aria-pressed={tab === 'activity'} onClick={() => setTab('activity')}>
            <Activity aria-hidden="true" />
            {t('log.tab.activity')}
          </button>
          <button type="button" aria-pressed={tab === 'daily'} onClick={() => setTab('daily')}>
            <CalendarDays aria-hidden="true" />
            {t('log.tab.daily')}
          </button>
          <button type="button" aria-pressed={tab === 'system'} onClick={() => setTab('system')}>
            <ScrollText aria-hidden="true" />
            {t('log.tab.system')}
          </button>
        </div>
      </div>
      {tab === 'activity' && (
        <ActivityTab key={`${focus.date}-${focus.userId}`} live={live} setLive={setLive} initialDate={focus.date} initialUser={focus.userId} />
      )}
      {tab === 'daily' && <DailyTab live={live} setLive={setLive} onOpenDay={openDay} />}
      {tab === 'system' && <SystemTab live={live} setLive={setLive} />}
    </section>
  )
}

function ActivityTab({ live, setLive, initialDate = null, initialUser = null }: LiveProps & { initialDate?: string | null; initialUser?: number | null }) {
  // null = "today", which rolls over at midnight while the page stays open.
  const [picked, setPicked] = useState<string | null>(initialDate === today() ? null : initialDate)
  const date = picked ?? today()
  const setDate = (day: string) => setPicked(day === today() ? null : day)
  const [userId, setUserId] = useState<number | null>(initialUser)
  const [category, setCategory] = useState<ActivityCategory>('all')
  const [page, setPage] = useState(1)
  const users = useLogPeople()
  const isToday = date === today()
  const activity = useActivity({ date, userId, category, page }, live && isToday)
  const data = activity.data
  const fresh = useFreshIds(data?.events, (event) => event.id)

  const reset = (apply: () => void) => {
    apply()
    setPage(1)
  }

  return (
    <div className="stack">
      <div className="panel log-filters">
        <label className="field compact">
          <span>{t('log.date')}</span>
          <input type="date" value={date} max={today()} onChange={(e) => e.target.value && reset(() => setDate(e.target.value))} />
        </label>
        <label className="field compact">
          <span>{t('log.person')}</span>
          <select value={userId ?? ''} onChange={(e) => reset(() => setUserId(e.target.value ? Number(e.target.value) : null))}>
            <option value="">{t('log.everyone')}</option>
            {users.data?.map((account) => (
              <option key={account.id} value={account.id}>
                {account.displayName} ({account.userName}){account.isActive ? '' : ` · ${t('log.inactive')}`}
              </option>
            ))}
          </select>
        </label>
        <label className="field compact">
          <span>{t('log.category')}</span>
          <select value={category} onChange={(e) => reset(() => setCategory(e.target.value as ActivityCategory))}>
            {categories.map((entry) => (
              <option key={entry} value={entry}>
                {t(`log.category.${entry}`)}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="button ghost" onClick={() => void activity.refetch()} disabled={activity.isFetching}>
          <RefreshCw aria-hidden="true" className={activity.isFetching ? 'spin' : undefined} />
          {t('log.refresh')}
        </button>
        <LiveSwitch live={live} setLive={setLive} today={isToday} updatedAt={activity.dataUpdatedAt} fetching={activity.isFetching} />
      </div>

      {activity.isError && <p className="form-error">{activity.error.message}</p>}

      {data && data.people.length > 0 && (
        <div className="log-people">
          {data.people.map((person) => (
            <PersonCard
              key={person.userId ?? 'none'}
              person={person}
              selected={userId !== null && person.userId === userId}
              onSelect={() => reset(() => setUserId(userId === person.userId ? null : person.userId))}
            />
          ))}
        </div>
      )}

      {data && (
        <div className="panel log-timeline">
          <h2 className="log-section-title">
            {t('log.timeline', { count: data.total.toLocaleString('vi-VN') })}
          </h2>
          {data.events.length === 0 ? (
            <p className="muted">{t('log.noActivity')}</p>
          ) : (
            <div className="table-scroll">
              <table className="data-table compact log-table">
                <thead>
                  <tr>
                    <th>{t('log.time')}</th>
                    <th>{t('log.person')}</th>
                    <th>{t('log.action')}</th>
                    <th>{t('log.target')}</th>
                    <th>{t('log.details')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.events.map((event) => (
                    <EventRow key={event.id} event={event} fresh={fresh.has(event.id)} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {data.total > data.pageSize && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </div>
      )}
    </div>
  )
}

export function PersonCard({ person, selected, onSelect, span }: { person: ActivityPerson; selected: boolean; onSelect: () => void; span?: string }) {
  const name = person.displayName ?? t('log.noAccount')
  const stats: [string, number, string][] = [
    ['log.stat.created', person.created, 'success'],
    ['log.stat.updated', person.updated, 'warn'],
    ['log.stat.deleted', person.deleted, 'danger'],
    ['log.stat.photos', person.photos, 'accent'],
    ['log.stat.logins', person.logins, 'neutral'],
  ]
  return (
    <button type="button" className={`log-person${selected ? ' selected' : ''}`} onClick={onSelect} aria-pressed={selected}>
      <span className="log-person-head">
        <Avatar name={name} url={person.avatarUrl} size={38} />
        <span className="log-person-name">
          <strong>{name}</strong>
          <small className="muted">
            {person.userName ? `@${person.userName} · ` : ''}
            {span ?? `${clock(person.first)} – ${clock(person.last)}`}
          </small>
        </span>
        <span className="log-person-total" title={t('log.stat.total')}>
          {person.total}
        </span>
      </span>
      <span className="log-person-stats">
        {stats.map(([key, value, tone]) => (
          <span key={key} className={`log-stat ${tone}${value === 0 ? ' zero' : ''}`}>
            <b>{value}</b>
            <span>{t(key)}</span>
          </span>
        ))}
      </span>
    </button>
  )
}

function EventRow({ event, fresh }: { event: ActivityEvent; fresh: boolean }) {
  const actor = event.actorName ?? (event.action === 'auth.login_failed' ? t('log.unknownPerson') : t('log.system'))
  return (
    <tr className={`log-row ${actionTone(event.action)}${fresh ? ' log-fresh' : ''}`}>
      <td className="log-time">{clock(event.at)}</td>
      <td>
        <span className="log-actor">
          <Avatar name={actor} url={event.actorAvatarUrl} size={24} />
          <span>{actor}</span>
        </span>
      </td>
      <td>
        <span className={`badge ${actionTone(event.action)}`}>{actionLabel(event.action)}</span>
      </td>
      <td>
        <Target event={event} />
      </td>
      <td className="log-details">
        <Details event={event} />
      </td>
    </tr>
  )
}

function Target({ event }: { event: ActivityEvent }) {
  if (event.targetType === 'product') {
    const code = event.mCode ?? str(event.details?.mCode) ?? `#${event.targetId}`
    const sub = [event.itemCode ?? str(event.details?.itemCode), event.customerName ?? str(event.details?.customerName)].filter(Boolean).join(' · ')
    return (
      <span className="log-target">
        {event.targetDeleted || event.action === 'product.deleted' ? (
          <span className="log-code deleted" title={t('log.deletedItem')}>
            {code}
          </span>
        ) : (
          <Link className="log-code" to={`/products/${event.targetId}`}>
            {code}
          </Link>
        )}
        {sub && <small className="muted">{sub}</small>}
      </span>
    )
  }
  if (event.targetType === 'user') {
    if (event.targetId !== null && event.targetId === event.actorId) return null // their own sign-in or profile
    const who = event.targetUserName ?? str(event.details?.userName)
    return who ? <span>@{who}</span> : null
  }
  const name = str(event.details?.name) ?? str(event.details?.code) ?? str(event.details?.fileName)
  return name ? <span>{name}</span> : null
}

function Details({ event }: { event: ActivityEvent }) {
  const details = event.details ?? {}
  const parts: ReactNode[] = []
  switch (event.action) {
    case 'product.updated': {
      const changes = Array.isArray(details.changes) ? (details.changes as FieldChange[]) : []
      if (changes.length > 0) {
        return (
          <ul className="log-changes">
            {changes.map((change, index) => (
              <li key={`${change.field}-${index}`}>
                <span className="log-field">{fieldLabel(change.field)}:</span> <span className="log-old">{show(change.from)}</span>
                <ArrowRight aria-hidden="true" className="log-arrow" />
                <span className="log-new">{show(change.to)}</span>
              </li>
            ))}
          </ul>
        )
      }
      const changed = Array.isArray(details.changed) ? (details.changed as string[]) : []
      if (changed.length > 0) parts.push(`${t('log.changedFields')}: ${changed.map(fieldLabel).join(', ')}`)
      break
    }
    case 'product.created':
    case 'product.deleted':
      parts.push([str(details.itemName), str(details.productType)].filter(Boolean).join(' · '))
      break
    case 'photo.uploaded':
      if (details.kind) parts.push(tOr(`log.photoKind.${String(details.kind)}`, String(details.kind)))
      break
    case 'photo.linked':
      parts.push(t('log.linkedPhotos', { linked: num(details.linked), total: num(details.total) }))
      break
    case 'import.committed':
      parts.push(t('log.importedRows', { rows: num(details.rows) }))
      break
    case 'auth.login':
    case 'auth.logout':
    case 'auth.login_failed':
      if (event.action === 'auth.login_failed' && details.userName) parts.push(`${t('log.triedName')}: ${String(details.userName)}`)
      if (details.ip) parts.push(`IP ${String(details.ip)}`)
      if (details.userAgent) parts.push(browserName(String(details.userAgent)))
      break
    default:
      for (const [key, value] of Object.entries(details)) {
        if (value === null || typeof value === 'object' || key === 'name' || key === 'code') continue
        parts.push(`${key}: ${String(value)}`)
      }
  }
  const text = parts.filter(Boolean).join(' · ')
  return text ? <span className="muted">{text}</span> : null
}

const str = (value: unknown): string | null => (typeof value === 'string' && value ? value : null)
const num = (value: unknown): string => (typeof value === 'number' ? value.toLocaleString('vi-VN') : '0')
const show = (value: string | null) => (value === null || value === '' ? t('log.empty') : value)

/** "Mozilla/5.0 … Chrome/131.0 …" -> "Chrome", enough to tell devices apart. */
export function browserName(agent: string): string {
  if (/Edg\//.test(agent)) return 'Edge'
  if (/OPR\//.test(agent)) return 'Opera'
  if (/Chrome\//.test(agent)) return /Mobile/.test(agent) ? 'Chrome (mobile)' : 'Chrome'
  if (/Firefox\//.test(agent)) return 'Firefox'
  if (/Safari\//.test(agent)) return /Mobile/.test(agent) ? 'Safari (mobile)' : 'Safari'
  return agent.slice(0, 40)
}

function SystemTab({ live, setLive }: LiveProps) {
  const [picked, setPicked] = useState<string | null>(null)
  const date = picked ?? today()
  const setDate = (day: string) => setPicked(day === today() ? null : day)
  const [level, setLevel] = useState<LogLevelFilter>('all')
  const [query, setQuery] = useState('')
  const q = useDebouncedValue(query.trim(), 300)
  const isToday = date === today()
  const log = useSystemLog(date, level, q, live && isToday)
  const [open, setOpen] = useState<string | null>(null)
  const data = log.data
  const lineKey = (line: { at: string; message: string }) => `${line.at}|${line.message}`
  const fresh = useFreshIds(data?.lines, lineKey)

  return (
    <div className="stack">
      <div className="panel log-filters">
        <label className="field compact">
          <span>{t('log.date')}</span>
          <select value={date} onChange={(e) => setDate(e.target.value)}>
            {[...new Set([today(), ...(data?.days ?? [])])].map((day) => (
              <option key={day} value={day}>
                {day.split('-').reverse().join('/')}
              </option>
            ))}
          </select>
        </label>
        <label className="field compact">
          <span>{t('log.level')}</span>
          <select value={level} onChange={(e) => setLevel(e.target.value as LogLevelFilter)}>
            <option value="all">{t('log.level.all')}</option>
            <option value="warning">{t('log.level.warning')}</option>
            <option value="error">{t('log.level.error')}</option>
          </select>
        </label>
        <label className="field compact log-search">
          <span>{t('log.search')}</span>
          <input type="search" value={query} placeholder={t('log.searchHint')} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <button type="button" className="button ghost" onClick={() => void log.refetch()} disabled={log.isFetching}>
          <RefreshCw aria-hidden="true" className={log.isFetching ? 'spin' : undefined} />
          {t('log.refresh')}
        </button>
        <LiveSwitch live={live} setLive={setLive} today={isToday} updatedAt={log.dataUpdatedAt} fetching={log.isFetching} />
      </div>
      {log.isError && <p className="form-error">{log.error.message}</p>}
      {data && (
        <div className="panel">
          <h2 className="log-section-title">
            {t('log.systemCount', { count: data.matched.toLocaleString('vi-VN') })}
            {data.truncated && <small className="muted"> · {t('log.truncated', { shown: data.lines.length })}</small>}
          </h2>
          {data.lines.length === 0 ? (
            <p className="muted">{t('log.noLines')}</p>
          ) : (
            <ol className="log-lines">
              {data.lines.map((line, index) => (
                <li key={`${lineKey(line)}|${index}`} className={`log-line ${line.level.toLowerCase()}${fresh.has(lineKey(line)) ? ' log-fresh' : ''}`}>
                  <span className="log-time">{clock(line.at)}</span>
                  <span className={`log-level ${line.level.toLowerCase()}`}>{tOr(`log.lvl.${line.level}`, line.level)}</span>
                  <span className="log-message">
                    {line.message}
                    {line.source && <small className="muted"> — {line.source.split('.').slice(-1)[0]}</small>}
                  </span>
                  {line.exception && (
                    <button type="button" className="button ghost small" onClick={() => setOpen(open === lineKey(line) ? null : lineKey(line))}>
                      {open === lineKey(line) ? t('log.hideError') : t('log.showError')}
                    </button>
                  )}
                  {line.exception && open === lineKey(line) && <pre className="log-exception">{line.exception}</pre>}
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  )
}
