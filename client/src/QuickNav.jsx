// Barra inferior con el indicador de la vista abierta y los mensajes sin leer.

import { useLayoutEffect, useRef } from 'react'
import { Icon } from './IconButton.jsx'
import { motionAllowed } from './motion.js'
import { navigationViews, quickNavIndex } from './navigation.js'

export default function QuickNav({ view, onNavigate, unreadCount }) {
  const activeIndex = quickNavIndex(view)
  const previousIndex = useRef(activeIndex)
  const underline = useRef(null)
  const unreadBadge = useRef(null)
  const previousUnreadCount = useRef(unreadCount)

  useLayoutEffect(() => {
    const from = previousIndex.current
    previousIndex.current = activeIndex
    if (from < 0 || activeIndex < 0 || from === activeIndex || !motionAllowed()) return
    const direction = Math.sign(activeIndex - from)

    // El contenedor se desplaza en CSS mientras la línea cambia de ancho.
    const stretch = underline.current?.animate?.([
      { transform: 'scaleX(1)' },
      { transform: `translateX(${direction * 3}px) scaleX(1.85)`, offset: .34, easing: 'ease-in-out' },
      { transform: 'scaleX(.8)', offset: .79, easing: 'ease-out' },
      { transform: 'scaleX(1)' },
    ], 320)

    return () => stretch?.cancel()
  }, [activeIndex])

  useLayoutEffect(() => {
    const increased = unreadCount > previousUnreadCount.current
    previousUnreadCount.current = unreadCount
    if (!increased || !motionAllowed()) return
    const pulse = unreadBadge.current?.animate?.([
      { transform: 'none' },
      { transform: 'scale(1.3, .86)', offset: .3 },
      { transform: 'scale(.9, 1.2)', offset: .6 },
      { transform: 'scale(1.05, .96)', offset: .82 },
      { transform: 'none' },
    ], { duration: 360, easing: 'ease-out' })
    return () => pulse?.cancel()
  }, [unreadCount])

  return (
    <nav className="quick-nav" aria-label="Accesos rápidos">
      <div className="quick-nav-inner" style={{ '--nav-count': navigationViews.length, '--active-index': activeIndex }}>
        {activeIndex >= 0 && <div className="quick-nav-indicator" aria-hidden="true">
          <span ref={underline} />
        </div>}
        {navigationViews.map(({ id, label }) => {
          const unread = id === 'chat' ? unreadCount : 0
          return (
            <button type="button" key={id} aria-current={view === id ? 'page' : undefined}
              aria-label={unread ? `Chat, ${unread} ${unread === 1 ? 'mensaje sin leer' : 'mensajes sin leer'}` : undefined}
              onClick={() => onNavigate(id)}>
              {id === 'chat' ? (
                <span className="quick-nav-chat-icon">
                  <Icon name={id} />
                  {unread > 0 && <span ref={unreadBadge} className="quick-nav-unread" aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}
                </span>
              ) : <Icon name={id} />}
              <span>{label}</span>
            </button>
          )
        })}
      </div>
    </nav>
  )
}
