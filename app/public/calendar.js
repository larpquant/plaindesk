function field(input, min, max) {
  const values = new Set()
  for (const part of input.split(',')) {
    const match = /^(\*|\d{1,2})(?:-(\d{1,2}))?(?:\/(\d{1,2}))?$/.exec(part)
    if (!match) throw Error('Check the five schedule fields.')
    const [, first, last, stride] = match
    const start = first === '*' ? min : Number(first)
    const end = last ? Number(last) : first === '*' || stride ? max : start
    const step = Number(stride || 1)
    if (start < min || end > max || start > end || !step || (first === '*' && last)) throw Error('Check the schedule range.')
    for (let i = start; i <= end; i += step) values.add(i)
  }
  return [...values].sort((a,b) => a-b)
}

// Enumerate local dates, then verify actual instants. Skip missing times and use
// the earlier occurrence of a repeated wall time to avoid duplicate charges.
export function nextCron(expression, zone, after) {
  if (typeof expression !== 'string' || expression.length > 120 || typeof zone !== 'string' || !zone || zone.length > 80)
    throw Error('Enter a schedule and time zone.')
  const fields = expression.trim().split(/\s+/)
  if (fields.length !== 5) throw Error('Use minute, hour, day, month and weekday.')
  const [minutes,hours,days,months,weekdays] = [[0,59],[0,23],[1,31],[1,12],[0,7]].map(([min,max],i) => field(fields[i],min,max))
  let formatter
  try {
    formatter = new Intl.DateTimeFormat('en-US', { timeZone:zone, year:'numeric', month:'numeric', day:'numeric', hour:'numeric', minute:'numeric', hourCycle:'h23' })
  } catch { throw Error('Choose a time zone such as Europe/Paris.') }
  function wall(time) {
    const parts = Object.fromEntries(formatter.formatToParts(time).map(p => [p.type,p.value]))
    return Date.UTC(+parts.year, parts.month-1, +parts.day, +parts.hour, +parts.minute)
  }
  const today = wall(after), day = 86400000
  for (let date = Math.floor(today/day)*day; date <= today + 3660*day; date += day) {
    const utc = new Date(date)
    if (!months.includes(utc.getUTCMonth()+1)) continue
    const dom = days.includes(utc.getUTCDate()), dow = weekdays.includes(utc.getUTCDay()) || (!utc.getUTCDay() && weekdays.includes(7))
    if (!(fields[2].startsWith('*') || fields[4].startsWith('*') ? dom && dow : dom || dow)) continue
    const offsets = [...new Set([date-day,date,date+day,date+2*day].map(t => wall(t)-t))].sort((a,b) => b-a)
    for (const hour of hours) for (const minute of minutes) {
      const local = date + (hour*60+minute)*60000
      if (local <= today) continue
      for (const offset of offsets) {
        const instant = local-offset
        if (wall(instant) !== local) continue
        if (instant > after) return instant
        break
      }
    }
  }
  throw Error('No matching date in the next ten years.')
}

export function fromWords(text) {
  const match = /^(?:every |on )?(day|daily|weekday|weekdays|sunday|monday|tuesday|wednesday|thursday|friday|saturday) at (\d{1,2})(?::(\d\d))?\s*(am|pm)?[, ]+(.+)$/i.exec(text.trim())
  if (!match) throw Error('Try “Every Monday at 9 am summarize the week”.')
  const [, day, hours, minutes = '0', period, prompt] = match
  if (+hours > 23 || +minutes > 59 || (period && (+hours < 1 || +hours > 12))) throw Error('Check the time.')
  const hour = period ? +hours%12 + (period.toLowerCase() === 'pm' ? 12 : 0) : +hours
  const index = 'sunday monday tuesday wednesday thursday friday saturday'.split(' ').indexOf(day.toLowerCase())
  const weekday = index >= 0 ? index : /^weekday/i.test(day) ? '1-5' : '*'
  return { prompt, cron: [+minutes,hour,'*','*',weekday].join(' ') }
}
