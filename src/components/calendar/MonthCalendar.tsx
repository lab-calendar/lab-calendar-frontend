import type {
  DatesSetArg,
  DayCellContentArg,
  EventClickArg,
  EventContentArg,
  MoreLinkContentArg,
  EventDropArg,
  EventInput,
} from '@fullcalendar/core'
import koLocale from '@fullcalendar/core/locales/ko'
import dayGridPlugin from '@fullcalendar/daygrid'
import interactionPlugin, {
  type EventResizeDoneArg,
} from '@fullcalendar/interaction'
import FullCalendar from '@fullcalendar/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CategoryKey } from '../../constants/categories'
import type { Urgency } from '../projects/deadlineUrgency'
import { useCanEdit } from '../../contexts/AuthContext'
import { useEventForm } from '../../contexts/EventFormContext'
import { useCategoryFilter } from '../../hooks/useCategoryFilter'
import { useContainerWidthChange } from '../../hooks/useContainerWidthChange'
import { useFocusDate } from '../../hooks/useFocusDate'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { toEventInput } from '../../api/events'
import {
  useDeleteEvent,
  useSaveEvent,
} from '../../queries/useEventMutations'
import { useEvents } from '../../queries/useEvents'
import { useProjects } from '../../queries/useProjects'
import {
  isEditableEvent,
  type CalendarEvent,
  type DateRange,
} from '../../types/domain'
import { addDays } from '../../utils/date'
import { useCategories } from '../../queries/useCategories'
import ErrorState from '../common/ErrorState'
import { emptyNoteFor } from './calendarStatus'
import { datesFromCalendarRange } from './eventDates'
import EventChip from './EventChip'
import EventDetailDialog from './EventDetailDialog'
import {
  formatEventHoverText,
  formatEventLabel,
  formatMoreLinkLabel,
} from './eventLabel'
import { urgencyForEvent, urgencyLookup } from './projectUrgency'
import styles from './MonthCalendar.module.css'
import HolidayDayNumber from './HolidayDayNumber'
import { calendarDateKey, holidayNamesOn, holidayNotice } from '../../data/publicHolidays'

function renderDayNumber(arg: DayCellContentArg) {
  return <HolidayDayNumber dayNumberText={arg.dayNumberText} holidayNames={holidayNamesOn(calendarDateKey(arg.date))} />
}

function holidayDayClasses(arg: DayCellContentArg) {
  return holidayNamesOn(calendarDateKey(arg.date)).length ? ['fc-public-holiday'] : []
}

function toFullCalendarEvent(event: CalendarEvent, urgency: Urgency): EventInput {
  return {
    id: event.id,
    title: formatEventLabel(event),
    start: event.startDate,
    // FullCalendar 의 종일 일정에서 end 는 배타적이라 표시 마지막 날 다음 날을 준다
    end: addDays(event.endDate, 1),
    allDay: true,
    // 자동 생성·구글 연동 일정은 다시 만들어져 덮어써지므로 드래그를 막는다
    editable: isEditableEvent(event),
    extendedProps: {
      categoryKey: event.categoryKey,
      urgency,
      // 칩에는 안 들어가는 참석 인원을 말풍선으로 내보낸다 (KAN-61)
      hoverText: formatEventHoverText(event),
    },
  }
}

/** 월별 그리드 캘린더 (기획서 2.1 우측 출력 영역). */
function MonthCalendar() {
  const { selected } = useCategoryFilter()
  const isMobile = useMediaQuery('(max-width: 767px)')

  /*
   * D-Day 위젯이 URL 에 찍어 둔 달로 옮긴다 (KAN-52).
   *
   * 달력이 보여주는 달은 FullCalendar 가 들고 있어서 prop 으로 넣을 수 없다. 처음
   * 그릴 때는 initialDate 가, 이미 떠 있을 때는 gotoDate 가 맡는다 — 위젯과 달력이
   * 같은 화면에 있으므로 두 번째가 실제로 쓰이는 쪽이다.
   */
  const { focusDate } = useFocusDate()
  const calendarRef = useRef<FullCalendar>(null)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!focusDate) return
    calendarRef.current?.getApi().gotoDate(focusDate)
  }, [focusDate])

  /*
   * 감싼 칸이 넓어지고 좁아지면 다시 재라고 이른다 (KAN-92).
   *
   * FullCalendar 는 **창** 크기가 바뀔 때만 스스로 다시 잰다. 그런데 제어 영역을
   * 접고 펴면 창은 그대로이고 이 칸만 넓어진다 — 그러면 요일 칸 너비를 옛 크기로
   * 계산해 둔 채 남아, 새로고침하기 전까지 달력이 화면에 맞지 않는다.
   */
  useContainerWidthChange(containerRef, () => {
    calendarRef.current?.getApi().updateSize()
  })

  /*
   * 인쇄 직전에 높이 묶음을 푼다 (KAN-104).
   *
   * 화면에서는 height="100%" 라 달력이 창에 맞춰 들어가고 안쪽이 스크롤된다.
   * 종이에는 스크롤이 없으니 그 높이에 그대로 잘린다.
   *
   * CSS 로 풀어 보려다 **빈 달력**이 나왔다 — 날짜 칸은 다 있는데 높이가 0 이었다.
   * FullCalendar 는 높이를 JS 로 재서 넣으므로, CSS 가 값을 치워도 다시 잴 사람이
   * 없다. 그래서 제 손으로 'auto' 를 쥐여 준다. 그러면 내용만큼 자란다.
   *
   * 두 가지 신호를 다 듣는다. beforeprint 는 크롬·파이어폭스가, matchMedia 는
   * 사파리가 확실히 준다. 같은 값을 두 번 넣는 것은 해가 없다.
   */
  useEffect(() => {
    const api = () => calendarRef.current?.getApi()
    const forPaper = () => api()?.setOption('height', 'auto')
    const forScreen = () => api()?.setOption('height', '100%')

    const query = window.matchMedia('print')
    const onQueryChange = (event: MediaQueryListEvent) => {
      if (event.matches) forPaper()
      else forScreen()
    }

    window.addEventListener('beforeprint', forPaper)
    window.addEventListener('afterprint', forScreen)
    query.addEventListener('change', onQueryChange)
    return () => {
      window.removeEventListener('beforeprint', forPaper)
      window.removeEventListener('afterprint', forScreen)
      query.removeEventListener('change', onQueryChange)
    }
  }, [])

  // FullCalendar 가 알려주는 표시 기간. 뷰를 옮기면 갱신되고 그때마다 다시 조회한다.
  const [range, setRange] = useState<DateRange | null>(null)
  const [viewYear, setViewYear] = useState<number | null>(null)
  const {
    data: events,
    isError,
    error,
    isFetching,
    refetch,
  } = useEvents(range)

  // 상세 팝업에서 보여줄 일정. 목록이 바뀌어 사라지면 자동으로 닫힌다.
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null)
  const selectedEvent =
    events?.find((event) => event.id === selectedEventId) ?? null

  const handleEventClick = useCallback((arg: EventClickArg) => {
    setSelectedEventId(arg.event.id)
  }, [])

  const closeDetail = useCallback(() => setSelectedEventId(null), [])

  /*
   * 칩 안에 카테고리 이름을 숨겨 둔다. 스크린 리더는 색을 읽어 주지 못하므로
   * 이름이 없으면 어느 분류의 일정인지 알 수가 없다. 이름은 서버가 준 것을 쓴다.
   */
  const { data: categories } = useCategories()
  const categoryNames = useMemo(
    () =>
      new Map(
        (categories ?? []).map((category) => [category.key, category.name]),
      ),
    [categories],
  )

  const renderEventContent = useCallback(
    (arg: EventContentArg) => {
      const categoryKey = arg.event.extendedProps.categoryKey as CategoryKey
      const urgency = arg.event.extendedProps.urgency as Urgency

      return (
        <EventChip
          title={arg.event.title}
          hoverText={arg.event.extendedProps.hoverText as string}
          categoryKey={categoryKey}
          categoryName={categoryNames.get(categoryKey) ?? ''}
          urgency={urgency}
          onActivate={() => setSelectedEventId(arg.event.id)}
        />
      )
    },
    [categoryNames],
  )

  /*
   * 접힌 일정을 여는 "+N개" 도 href 없는 a 라 키보드로 닿지 않는다. 거기서만
   * 열리는 일정이 있으므로, 닿지 못하면 그 일정들은 키보드로 볼 방법이 없다.
   * FullCalendar 는 감싸는 a 의 클릭만 들으므로 키보드도 같은 경로를 태운다.
   *
   * 적는 문구는 formatMoreLinkLabel 이 고른다 — 좁은 화면에서는 눈에 보이는 글자만
   * "+N" 으로 줄고, 읽어 주는 이름은 "N개 더 보기" 로 남는다 (KAN-112).
   */
  const renderMoreLink = useCallback(
    (arg: MoreLinkContentArg) => {
      const { text, accessibleName } = formatMoreLinkLabel(arg.num, isMobile)
      return (
        <span
          role="button"
          tabIndex={0}
          aria-label={accessibleName}
          onKeyDown={(keyEvent) => {
            if (keyEvent.key !== 'Enter' && keyEvent.key !== ' ') return
            keyEvent.preventDefault()
            keyEvent.currentTarget.closest('a')?.click()
          }}
        >
          {text}
        </span>
      )
    },
    [isMobile],
  )

  /*
   * 조회 등급에는 수정·삭제 핸들러를 아예 넘기지 않는다. 상세 팝업은 핸들러가 없으면
   * 해당 버튼을 그리지 않으므로, 여기서 끊는 것으로 진입점이 사라진다.
   * 화면에서 가리는 것은 편의일 뿐이고 실제 차단은 서버가 한다 (KAN-35).
   */
  const canEdit = useCanEdit()

  const { startEdit } = useEventForm()
  const handleEdit = useCallback(
    (event: CalendarEvent) => {
      startEdit(event)
      setSelectedEventId(null)
    },
    [startEdit],
  )

  const deleteEvent = useDeleteEvent()
  const handleDelete = useCallback(
    (event: CalendarEvent) => {
      deleteEvent.mutate(event.id, {
        onSuccess: () => setSelectedEventId(null),
      })
    },
    [deleteEvent],
  )

  /*
   * 드래그로 옮기거나 기간을 늘리면 곧바로 저장한다.
   * 저장에 실패하면 FullCalendar 가 이미 화면에서 옮겨 놓은 일정을 되돌려야
   * 화면과 데이터가 어긋나지 않는다.
   */
  const saveEvent = useSaveEvent()
  const handleEventChange = useCallback(
    async (arg: EventDropArg | EventResizeDoneArg) => {
      const original = events?.find(({ id }) => id === arg.event.id)
      if (!original) {
        arg.revert()
        return
      }

      const dates = datesFromCalendarRange(
        arg.event.startStr,
        arg.event.endStr,
      )

      try {
        await saveEvent.mutateAsync({
          id: original.id,
          input: { ...toEventInput(original), ...dates },
        })
      } catch {
        arg.revert()
      }
    },
    [events, saveEvent],
  )

  const handleDatesSet = useCallback((arg: DatesSetArg) => {
    setViewYear(arg.view.currentStart.getFullYear())
    setRange({
      from: arg.startStr.slice(0, 10),
      // endStr 은 배타적이라 하루를 빼면 실제 마지막 표시일이 된다
      to: addDays(arg.endStr.slice(0, 10), -1),
    })
  }, [])

  /*
   * 마감이 급한 과제의 준비 기간을 강조한다 (KAN-53).
   *
   * 이미 받아둔 과제 목록을 그대로 쓴다 — D-Day 위젯과 같은 쿼리라 달력 때문에
   * 더 부르지 않고, 두 화면이 항상 같은 기준으로 빨간불을 켜게 된다.
   */
  const { data: projects } = useProjects()
  const urgencies = useMemo(() => urgencyLookup(projects), [projects])

  // 카테고리 필터는 받아둔 목록에서 거른다. 필터를 바꿔도 다시 조회하지 않는다.
  const visibleEvents = useMemo(
    () =>
      (events ?? [])
        .filter((event) => selected.includes(event.categoryKey))
        .map((event) => toFullCalendarEvent(event, urgencyForEvent(event, urgencies))),
    [events, selected, urgencies],
  )

  const emptyNote = emptyNoteFor(events, visibleEvents.length)

  return (
    <div ref={containerRef} className={styles.calendar}>
      {isFetching ? (
        <>
          <div className={styles.loadingBar} aria-hidden="true" />
          <span className="sr-only" role="status">
            일정을 불러오는 중입니다
          </span>
        </>
      ) : null}

      {isError ? (
        <ErrorState
          title="일정을 불러오지 못했습니다."
          error={error}
          onRetry={() => void refetch()}
          isRetrying={isFetching}
          compact
        />
      ) : null}

      {emptyNote ? <p className={styles.emptyNote}>{emptyNote}</p> : null}

      {viewYear !== null && holidayNotice(viewYear) ? (
        <p className={styles.emptyNote} role="status">{holidayNotice(viewYear)}</p>
      ) : null}

      <FullCalendar
        ref={calendarRef}
        plugins={[dayGridPlugin, interactionPlugin]}
        {...(focusDate ? { initialDate: focusDate } : {})}
        initialView="dayGridMonth"
        locale={koLocale}
        height="100%"
        headerToolbar={
          isMobile
            ? { left: 'prev,next', center: 'title', right: 'today' }
            : { left: 'prev,next today', center: 'title', right: '' }
        }
        datesSet={handleDatesSet}
        dayCellContent={renderDayNumber}
        dayCellClassNames={holidayDayClasses}
        events={visibleEvents}
        eventContent={renderEventContent}
        moreLinkContent={renderMoreLink}
        eventClick={handleEventClick}
        eventDrop={handleEventChange}
        eventResize={handleEventChange}
        // 조회 등급은 통째로 잠그고, 편집 등급은 개별 일정의 editable 로 다시 걸러진다
        editable={canEdit}
        fixedWeekCount={false}
        // 셀이 좁은 모바일에서는 표시 개수를 줄이고 나머지는 "+N개"로 접는다
        dayMaxEvents={isMobile ? 2 : 3}
        expandRows
      />

      <EventDetailDialog
        event={selectedEvent}
        onClose={closeDetail}
        onEdit={canEdit ? handleEdit : undefined}
        onDelete={canEdit ? handleDelete : undefined}
        isDeleting={deleteEvent.isPending}
      />
    </div>
  )
}

export default MonthCalendar
