// Ajuste manual de los acordes en el editor: arrastrar, tocar el acorde y luego la letra, o usar las flechas.

import { useEffect, useRef, useState } from 'react'
import { moveChord } from './chord-alignment.js'

export default function ChordAlignment({ text, rows, file, disabled, onMove }) {
  const [selected, setSelected] = useState(null)
  const [error, setError] = useState('')
  const image = useRef(null)
  const drag = useRef(null)
  const suppressClick = useRef(false)
  const lines = text.split(/\r?\n/u)

  useEffect(() => {
    if (!file) return
    const url = URL.createObjectURL(file)
    image.current.src = url
    return () => URL.revokeObjectURL(url)
  }, [file])

  // Coloca el acorde sobre la letra de la columna to. Devuelve true si se movió.
  function place(row, to, from = selected?.start) {
    if (disabled || to < 0 || to >= lines[row.lyricIndex].length) return
    const moved = moveChord(lines[row.index], row.notes, from, to)
    if (!moved) {
      setError('Esa posición se superpone con otro acorde. Elige otra letra.')
      return
    }
    if (!onMove(row.index, moved)) return
    setSelected({ index: row.index, start: to })
    setError('')
    return true
  }

  function startDrag(event, row, start) {
    if (disabled || drag.current || !event.isPrimary || event.button !== 0) return
    suppressClick.current = false
    drag.current = { id: event.pointerId, start, x: event.clientX, moved: false }
    event.currentTarget.setPointerCapture(event.pointerId)
    setSelected({ index: row.index, start })
    setError('')
  }

  function followDrag(event) {
    const active = drag.current
    if (active?.id !== event.pointerId) return
    const x = event.clientX - active.x
    if (!active.moved && Math.abs(x) < 5) return
    active.moved = true
    event.currentTarget.style.transform = `translateX(${x}px)`
  }

  function finishDrag(event, row) {
    const active = drag.current
    if (active?.id !== event.pointerId) return
    drag.current = null
    const button = event.currentTarget
    button.style.removeProperty('transform')
    if (!active.moved) return
    suppressClick.current = true
    if (event.type !== 'pointerup') return

    // La columna se toma de la línea original del acorde, usando solo la posición horizontal.
    const line = button.closest('.chord-alignment-row')
    const lyric = line.querySelector('.chord-alignment-lyric')
    if (!lyric) return
    const letter = Array.from(lyric.querySelectorAll('[data-column]')).find((candidate) => {
      const { left, right } = candidate.getBoundingClientRect()
      return event.clientX >= left && event.clientX < right
    })
    if (letter) place(row, Number(letter.dataset.column), active.start)
  }

  function moveWithKeyboard(event, row, start) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const to = start + (event.key === 'ArrowLeft' ? -1 : 1)
    const line = event.currentTarget.closest('.chord-alignment-row')
    if (place(row, to, start)) {
      requestAnimationFrame(() => line.querySelector(`[data-chord-column="${to}"]`)?.focus())
    }
  }

  const current = rows.find(({ index }) => index === selected?.index)

  return (
    <details className="chord-alignment">
      <summary>Alinear acordes</summary>
      <p className="meta">Mantén pulsado el acorde, arrástralo a la izquierda o a la derecha y suéltalo encima de la letra. También puedes tocar primero el acorde y luego la letra.</p>
      <div className="chord-alignment-content">
        {file && <img ref={image} alt="Imagen original de la canción" className="chord-alignment-original" />}
        <div className="chord-alignment-rows">
          {rows.map((row) => {
            const active = row === current
            const lyric = lines[row.lyricIndex]
            const chords = lines[row.index]
            let end = 0
            return (
              <div className="chord-alignment-row" key={row.index}>
                <div className="chord-alignment-line">
                  {row.notes.map(({ chord, start, length }) => {
                    const gap = chords.slice(end, start)
                    end = start + length
                    return (
                      <span key={start}>
                        {gap}
                        <button type="button" className="chord-alignment-note" disabled={disabled}
                          aria-label={`Seleccionar acorde ${chord}`} aria-pressed={active && selected.start === start}
                          data-chord-column={start}
                          onPointerDown={(event) => startDrag(event, row, start)}
                          onPointerMove={followDrag}
                          onPointerUp={(event) => finishDrag(event, row)}
                          onPointerCancel={(event) => finishDrag(event, row)}
                          onLostPointerCapture={(event) => finishDrag(event, row)}
                          onContextMenu={(event) => event.preventDefault()}
                          onKeyDown={(event) => moveWithKeyboard(event, row, start)}
                          onClick={(event) => {
                            if (event.detail && suppressClick.current) return
                            setSelected({ index: row.index, start })
                            setError('')
                          }}>
                          {chords.slice(start, end)}
                        </button>
                      </span>
                    )
                  })}
                </div>
                {active ? (
                  <button type="button" className="chord-alignment-line chord-alignment-lyric" disabled={disabled}
                    aria-label={`Colocar el acorde en ${lyric.trim()}`}
                    onClick={(event) => {
                      const column = event.target.dataset.column
                      if (column !== undefined) place(row, Number(column))
                    }}>
                    {lyric.split('').map((letter, column) => (
                      <span key={column} data-column={column} data-current={column === selected.start}>{letter}</span>
                    ))}
                  </button>
                ) : <div className="chord-alignment-line">{lyric}</div>}
              </div>
            )
          })}
        </div>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </details>
  )
}
