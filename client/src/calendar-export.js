// Copia un evento al calendario del teléfono: un archivo .ics para Apple o un enlace de Google Calendar.

// Los eventos no tienen hora de finalización. En el calendario ocupan una hora.
const eventDuration = 60 * 60_000
const encoder = new TextEncoder()

export function detectCalendarPlatform(device) {
  const { userAgent = '', userAgentData, platform, maxTouchPoints = 0 } = device ?? {}
  if (userAgentData?.platform === 'Android' || /Android/iu.test(userAgent)) return 'android'
  // Safari en iPad puede identificarse como Mac al solicitar la versión de escritorio.
  const ipadDesktopMode = maxTouchPoints > 1 && (platform === 'MacIntel' || /Macintosh/iu.test(userAgent))
  if (/iPhone|iPad|iPod/iu.test(userAgent) || ipadDesktopMode) return 'apple'
  return 'other'
}

// Fecha en UTC con el formato 20261224T180000Z.
function calendarDate(timestamp) {
  return new Date(timestamp).toISOString().replace(/[-:]|\.\d{3}/gu, '')
}

function calendarText(text) {
  return text.replaceAll('\\', '\\\\').replace(/\r\n|\r|\n/gu, '\\n').replace(/[;,]/gu, '\\$&')
}

function foldCalendarLine(line) {
  // iCalendar pliega líneas largas por bytes, sin partir los caracteres UTF-8.
  let bytes = 0
  let folded = ''
  for (const character of line) {
    const length = encoder.encode(character).length
    if (bytes + length > 75) {
      folded += '\r\n '
      bytes = 1
    }
    folded += character
    bytes += length
  }
  return folded
}

function calendarFileContent(event, now = Date.now()) {
  // El calendario externo recibe una copia con un UID estable y las alertas elegidas.
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Ministros de Adoracion//Eventos//ES',
    'BEGIN:VEVENT',
    'UID:' + event.id,
    'DTSTAMP:' + calendarDate(now),
    'DTSTART:' + calendarDate(event.startsAt),
    'DTEND:' + calendarDate(event.startsAt + eventDuration),
    'SUMMARY:' + calendarText(event.name),
    'LOCATION:' + calendarText(event.location),
    ...event.reminderMinutes.flatMap((minutes) => [
      'BEGIN:VALARM', 'ACTION:DISPLAY',
      'TRIGGER:' + (minutes === 1440 ? '-P1D' : '-PT' + minutes + 'M'),
      'DESCRIPTION:' + calendarText(event.name),
      'END:VALARM',
    ]),
    'END:VEVENT', 'END:VCALENDAR',
  ].map(foldCalendarLine).join('\r\n') + '\r\n'
}

export function googleCalendarUrl(event, reminderLabels) {
  // El formulario de Google recibe los tiempos en UTC. El usuario confirma sus avisos allí.
  const url = new URL('https://calendar.google.com/calendar/render')
  url.search = new URLSearchParams({
    action: 'TEMPLATE',
    text: event.name,
    location: event.location,
    dates: calendarDate(event.startsAt) + '/' + calendarDate(event.startsAt + eventDuration),
    ctz: 'America/Costa_Rica',
  }).toString()
  if (reminderLabels) url.searchParams.set('details', 'Recordatorios de Ministros: ' + reminderLabels + '.')
  return url.href
}

// Usa el menú de compartir si admite archivos. Si no, descarga el archivo.
export async function openCalendarFile(event) {
  const file = new File([calendarFileContent(event)], 'evento-ministros.ics', { type: 'text/calendar' })
  const shareData = { files: [file] }
  if (navigator.canShare?.(shareData)) {
    try {
      await navigator.share(shareData)
      return
    } catch (error) {
      if (error.name === 'AbortError') return
    }
  }
  const link = document.createElement('a')
  const url = URL.createObjectURL(file)
  link.href = url
  link.download = file.name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
