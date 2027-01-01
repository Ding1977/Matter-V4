/**
 * Calendar view: Monday-first month grid rendered from the UTC civil-day
 * projection with month navigation, today highlight, status-colored Item
 * chips capped at three per cell with a +N popover, a narrow-container day
 * agenda, an unscheduled rail, and loading / empty / error states.
 *
 * @module @matter/ui-matter/client/apply/views/CalendarView
 */
import { useMemo, useRef, useState, type ReactNode } from 'react'
import {
  StateDot,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type {
  CapabilityDescriptor,
  Item,
  MatterViewState,
} from '../../contract/index.ts'
import {
  CALENDAR_MAX_ENTRIES_PER_DAY,
  isoDay,
  toCalendarViewModel,
  todayCivilDay,
  type CalendarCell,
  type CalendarEntry,
} from '../../domain/index.ts'
import type { MatterLocaleKey, Translate } from '../locale.ts'
import { Popover } from './Popover.tsx'
import { StateBox } from './StateBox.tsx'
import { statusDotState, statusLabel } from './view-helpers.tsx'
import { useNarrowContainer } from './viewport-hooks.tsx'
import css from './calendar-view.module.css'

const MS_PER_DAY = 86_400_000

const MONTH_KEYS: readonly MatterLocaleKey[] = [
  'calendar.month.1',
  'calendar.month.2',
  'calendar.month.3',
  'calendar.month.4',
  'calendar.month.5',
  'calendar.month.6',
  'calendar.month.7',
  'calendar.month.8',
  'calendar.month.9',
  'calendar.month.10',
  'calendar.month.11',
  'calendar.month.12',
]

const WEEKDAY_KEYS: readonly MatterLocaleKey[] = [
  'calendar.weekday.mon',
  'calendar.weekday.tue',
  'calendar.weekday.wed',
  'calendar.weekday.thu',
  'calendar.weekday.fri',
  'calendar.weekday.sat',
  'calendar.weekday.sun',
]

/** Props of the calendar view. */
export interface CalendarViewProps {
  /** Items in display order. */
  readonly items: readonly Item[]
  /** Optional descriptors carried for parity with other views. */
  readonly descriptors?: readonly CapabilityDescriptor[]
  /** Optional view state carried for parity with other views. */
  readonly viewState?: MatterViewState
  /** Open one item by id. */
  readonly onOpenItem: (id: string) => void
  /** Optional selected entry id. */
  readonly selectedId?: string
  /** Surface state; defaults to ready. */
  readonly status?: 'loading' | 'ready' | 'error'
  /** Retry callback for the error state. */
  readonly onRetry?: () => void
  /** Controlled displayed month in `YYYY-MM` form; omit for local state. */
  readonly month?: string | undefined
  /** Called when navigation changes the month; omit for local state. */
  readonly onMonthChange?: (month: string | undefined) => void
  /** UTC day number used for today highlighting; defaults to the local civil date. */
  readonly today?: number
  /** Matter translator. */
  readonly t: Translate
}

function weekdayIndexOfDay(day: number): number {
  const dow = new Date(day * MS_PER_DAY).getUTCDay()
  return (dow + 6) % 7
}

function weekdayLabelOf(t: Translate, day: number): string {
  const key = WEEKDAY_KEYS[weekdayIndexOfDay(day)] ?? WEEKDAY_KEYS[0]
  return t(key ?? 'calendar.weekday.mon')
}

function shiftMonth(month: string, delta: number): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month)
  const year = match === null ? 1970 : Number(match[1])
  const monthNumber = match === null ? 1 : Number(match[2])
  const date = new Date(Date.UTC(year, monthNumber - 1 + delta, 1))
  const nextYear = String(date.getUTCFullYear()).padStart(4, '0')
  const nextMonth = String(date.getUTCMonth() + 1).padStart(2, '0')
  return `${nextYear}-${nextMonth}`
}

function dayNumber(date: string): string {
  return String(Number(date.slice(8, 10)))
}

function chipClassFor(source: 'grid' | 'agenda' | 'popover'): string {
  if (source === 'agenda') return css.agendaRow
  if (source === 'popover') return css.popoverRow
  return css.chip
}

/**
 * Render the calendar month view for the current Items.
 * @param props - items, callbacks, month state, today, and translator.
 * @returns the calendar view element.
 */
export function CalendarView({
  items,
  onOpenItem,
  selectedId,
  status = 'ready',
  onRetry,
  month,
  onMonthChange,
  today: todayProp,
  t,
}: CalendarViewProps): ReactNode {
  const [localMonth, setLocalMonth] = useState<string | undefined>(month)
  const [openDay, setOpenDay] = useState<string | undefined>(undefined)
  const rootRef = useRef<HTMLDivElement>(null)
  const narrow = useNarrowContainer(rootRef, 640)
  const today = todayProp ?? todayCivilDay()
  const shownMonth = onMonthChange === undefined ? localMonth : month
  const model = useMemo(
    () => toCalendarViewModel(items, {
      ...(shownMonth === undefined ? {} : { month: shownMonth }),
      weekStartsOn: 1,
      today,
      maxEntriesPerDay: Math.max(1, items.length),
    }),
    [items, shownMonth, today],
  )

  if (status === 'loading') {
    return (
      <div
        className={css.root}
        data-matter-view="calendar"
        data-matter-state="loading"
        role="status"
        aria-live="polite"
      >
        <span className={css.srOnly}>{t('calendar.loading')}</span>
        <div className={css.skeletonGrid} aria-hidden="true">
          {['w0', 'w1', 'w2', 'w3', 'w4', 'w5'].map(weekKey => (
            ['d0', 'd1', 'd2', 'd3', 'd4', 'd5', 'd6'].map(dayKey => (
              <span key={`${weekKey}-${dayKey}`} className={css.skeletonCell} />
            ))
          ))}
        </div>
      </div>
    )
  }
  if (status === 'error') {
    return (
      <div className={css.root} data-matter-view="calendar">
        <StateBox
          kind="error"
          page
          t={t}
          actionLabel={t('state.retry')}
          {...(onRetry === undefined ? {} : { onAction: onRetry })}
        />
      </div>
    )
  }
  if (items.length === 0) {
    return (
      <div className={css.root} data-matter-view="calendar">
        <StateBox kind="empty" page t={t} />
      </div>
    )
  }

  const changeMonth = (next: string): void => {
    setOpenDay(undefined)
    if (onMonthChange !== undefined) onMonthChange(next)
    else setLocalMonth(next)
  }
  const goToday = (): void => {
    changeMonth(isoDay(today).slice(0, 7))
  }
  const monthParts = model.month.split('-')
  const yearLabel = monthParts[0] ?? ''
  const monthIndex = Math.max(0, Math.min(11, Number(monthParts[1]) - 1))
  const monthLabel = t(MONTH_KEYS[monthIndex] ?? 'calendar.month.1')
  const monthTitle = t('calendar.month_title', { year: yearLabel, month: monthLabel })
  const undatedRail = model.undated.length === 0
    ? null
    : (
      <div className={css.undated} data-calendar-undated="">
        <div className={css.undatedTitle}>
          {t('calendar.undated_title', { count: model.undated.length })}
        </div>
        <div className={css.undatedList}>
          {model.undated.map(entry => (
            <button
              key={entry.id}
              type="button"
              className={css.undatedChip}
              data-calendar-undated-entry={entry.id}
              aria-label={t('calendar.chip_label', {
                title: entry.title,
                status: statusLabel(t, entry.status),
              })}
              onClick={() => { onOpenItem(entry.id) }}
            >
              <StateDot state={statusDotState(entry.status)} size={8} />
              <span className={css.chipTitle}>{entry.title}</span>
              {entry.milestone ? <span className={css.milestone} aria-hidden="true" /> : null}
            </button>
          ))}
        </div>
      </div>
    )

  if (model.undated.length === items.length) {
    return (
      <div className={css.root} data-matter-view="calendar">
        <StateBox
          kind="empty"
          page
          t={t}
          title={t('calendar.empty_title')}
          description={t('calendar.empty_description')}
        />
        {undatedRail}
      </div>
    )
  }

  const renderChip = (entry: CalendarEntry, source: 'grid' | 'agenda' | 'popover'): ReactNode => (
    <button
      key={`${source}-${entry.id}`}
      type="button"
      className={chipClassFor(source)}
      data-calendar-entry={entry.id}
      data-milestone={entry.milestone ? 'true' : 'false'}
      data-selected={selectedId === entry.id ? 'true' : 'false'}
      aria-label={t('calendar.chip_label', {
        title: entry.title,
        status: statusLabel(t, entry.status),
      })}
      onClick={() => {
        setOpenDay(undefined)
        onOpenItem(entry.id)
      }}
    >
      <span className={css.chipDot}><StateDot state={statusDotState(entry.status)} size={8} /></span>
      <span className={css.chipTitle}>{entry.title}</span>
      {entry.milestone ? <span className={css.milestone} aria-hidden="true" /> : null}
      {source === 'agenda'
        ? <span className={css.agendaStatus}>{statusLabel(t, entry.status)}</span>
        : null}
    </button>
  )

  const renderCell = (cell: CalendarCell): ReactNode => {
    const visibleEntries = cell.entries.slice(0, CALENDAR_MAX_ENTRIES_PER_DAY)
    const overflow = cell.entries.length - visibleEntries.length
    const open = openDay === cell.date
    return (
      <div
        key={cell.date}
        className={css.dayCell}
        role="gridcell"
        data-calendar-day={cell.date}
        data-in-month={cell.inMonth ? 'true' : 'false'}
        data-today={cell.isToday ? 'true' : 'false'}
        aria-current={cell.isToday ? 'date' : undefined}
      >
        <span className={css.dayNumber}>{dayNumber(cell.date)}</span>
        <div className={css.cellEntries}>
          {visibleEntries.map(entry => renderChip(entry, 'grid'))}
          {overflow > 0
            ? (
              <Popover
                open={open}
                onOpenChange={(nextOpen) => { setOpenDay(nextOpen ? cell.date : undefined) }}
                label={t('calendar.day_popover', { date: cell.date })}
                width={260}
                align="start"
                trigger={(toggle) => (
                  <button
                    type="button"
                    className={css.moreBtn}
                    data-calendar-overflow={cell.date}
                    aria-label={t('calendar.overflow_label', { count: overflow, date: cell.date })}
                    aria-haspopup="dialog"
                    aria-expanded={open}
                    onClick={toggle}
                  >
                    {t('calendar.overflow', { count: overflow })}
                  </button>
                )}
              >
                <div className={css.popover}>
                  <p className={css.popoverTitle}>
                    {t('calendar.day_heading', {
                      date: cell.date,
                      weekday: weekdayLabelOf(t, cell.day),
                      count: cell.entries.length,
                    })}
                  </p>
                  <div className={css.popoverList}>
                    {cell.entries.map(entry => renderChip(entry, 'popover'))}
                  </div>
                </div>
              </Popover>
            )
            : null}
        </div>
      </div>
    )
  }

  const agendaDays = model.weeks
    .flat()
    .filter(cell => cell.inMonth && cell.entries.length > 0)

  return (
    <div className={css.root} ref={rootRef} data-matter-view="calendar">
      <div className={css.toolbar} data-calendar-toolbar="">
        <div className={css.nav}>
          <Tooltip side="bottom" portal label={t('calendar.prev_month')}>
            <button
              type="button"
              className={css.navBtn}
              data-calendar-control="prev"
              aria-label={t('calendar.prev_month')}
              onClick={() => { changeMonth(shiftMonth(model.month, -1)) }}
            >
              <ChevronLeft size={14} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </Tooltip>
          <h2 className={css.monthTitle} data-calendar-month={model.month}>{monthTitle}</h2>
          <Tooltip side="bottom" portal label={t('calendar.next_month')}>
            <button
              type="button"
              className={css.navBtn}
              data-calendar-control="next"
              aria-label={t('calendar.next_month')}
              onClick={() => { changeMonth(shiftMonth(model.month, 1)) }}
            >
              <ChevronRight size={14} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </Tooltip>
          <button
            type="button"
            className={css.todayBtn}
            data-calendar-control="today"
            onClick={goToday}
          >
            {t('calendar.today')}
          </button>
        </div>
      </div>
      {narrow
        ? (
          <div className={css.agenda} data-calendar-agenda="">
            {agendaDays.length === 0
              ? <p className={css.agendaEmpty}>{t('calendar.no_month_entries')}</p>
              : agendaDays.map(cell => (
                <section
                  key={cell.date}
                  className={css.agendaDay}
                  data-calendar-agenda-day={cell.date}
                  data-today={cell.isToday ? 'true' : 'false'}
                >
                  <h3 className={css.agendaHead}>
                    {t('calendar.day_heading', {
                      date: cell.date,
                      weekday: weekdayLabelOf(t, cell.day),
                      count: cell.entries.length,
                    })}
                  </h3>
                  <div className={css.agendaList}>
                    {cell.entries.map(entry => renderChip(entry, 'agenda'))}
                  </div>
                </section>
              ))}
          </div>
        )
        : (
          <div className={css.grid} role="grid" aria-label={t('calendar.grid_label')}>
            <div className={css.weekdays} role="row">
              {WEEKDAY_KEYS.map((key, index) => (
                <div
                  key={key}
                  className={css.weekday}
                  role="columnheader"
                  data-weekend={index >= 5 ? 'true' : 'false'}
                >
                  {t(key)}
                </div>
              ))}
            </div>
            {model.weeks.map((week, weekIndex) => (
              <div key={`week-${String(weekIndex)}`} className={css.week} role="row">
                {week.map(cell => renderCell(cell))}
              </div>
            ))}
          </div>
        )}
      {undatedRail}
    </div>
  )
}
