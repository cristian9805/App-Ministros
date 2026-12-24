import { useId, useRef, useState } from 'react'
import { dismissDialog, isDialogBackdropClick } from './motion.js'

// Botón que abre una ventana de opciones. groups las divide en pestañas, como Mayor y Menor.
export default function ChoiceGrid({ label, title, value, valueLabel, options, groups, disabled, allowReselect = false, onChange }) {
  const dialog = useRef(null)
  const id = useId()
  const [groupId, setGroupId] = useState(null)
  const group = groups?.find(({ id }) => id === groupId)
    ?? groups?.find(({ options }) => options.some((option) => option.value === value))
    ?? groups?.[0]
  const choices = group?.options ?? options

  function open() {
    const element = dialog.current
    element.showModal()
    element.querySelector('.choice-grid-options [aria-pressed="true"]')?.focus()
  }

  function choose(choice) {
    dismissDialog(dialog.current, () => {
      // En vivo, confirmar el tono que ya aparece también lo fija para los cambios de capo.
      if (allowReselect || choice !== value) onChange(choice)
    })
  }

  return (
    <>
      <button type="button" className="button button-quiet choice-grid-trigger" disabled={disabled}
        aria-haspopup="dialog" aria-controls={id} onClick={open}>
        <span>{label}</span>
        <strong>{valueLabel}</strong>
      </button>
      <dialog id={id} ref={dialog} className="choice-grid-dialog" aria-labelledby={id + '-title'} closedby="closerequest"
        onCancel={(event) => {
          event.preventDefault()
          event.stopPropagation()
          dismissDialog(dialog.current)
        }}
        onClose={(event) => {
          event.stopPropagation()
          setGroupId(null)
        }}
        onClick={(event) => {
          if (isDialogBackdropClick(event)) dismissDialog(dialog.current)
        }}>
        <div className="choice-grid-content">
          <h2 id={id + '-title'}>{title}</h2>
          {groups && (
            <div className="choice-grid-groups" role="group" aria-label="Modo">
              {groups.map(({ id, label }) => (
                <button key={id} type="button" className="button button-quiet" aria-pressed={group.id === id}
                  onClick={() => setGroupId(id)}>{label}</button>
              ))}
            </div>
          )}
          <div className="choice-grid-options">
            {/* La marca Original identifica el tono guardado. aria-pressed sigue la selección actual. */}
            {choices.map(({ value: choice, label, wide, description, original }) => (
              <button key={choice} type="button"
                className={`button button-quiet${wide ? ' choice-grid-wide' : ''}${original ? ' choice-grid-original' : ''}`}
                aria-pressed={value === choice} title={description} onClick={() => choose(choice)}>
                {label}{original && <small>Original</small>}
              </button>
            ))}
          </div>
        </div>
      </dialog>
    </>
  )
}
