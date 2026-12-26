// Editor de canciones: escribir, importar un archivo, revisar la vista previa y guardar.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { getSong, importSongDocument, previewSong, saveNewSong, saveSong } from './api.js'
import CapoSelect from './CapoSelect.jsx'
import ChordAlignment from './ChordAlignment.jsx'
import ChoiceGrid from './ChoiceGrid.jsx'
import IconButton from './IconButton.jsx'
import { dismissDialog } from './motion.js'
import { prepareSongFile, songFileAccept } from './song-file.js'
import SongSheet from './SongSheet.jsx'
import { formatSongKey, toSharpTone } from './song-key.js'
import { songPad, writtenPad } from '../../shared/song-pad.js'

// El formato con columnas y sus límites se definen en server/src/chords.js y song-import.js.
const alignedHeader = '#!columnas\n'
const sourceLimit = 48_000
const automaticPad = 'auto'
const modes = [['major', 'Mayor'], ['minor', 'Menor']]
const blankSong = { title: '', artist: '', externalUrl: '', tone: '', mode: 'major', pad: '', source: '' }

function createSongId() {
  // randomUUID exige HTTPS. getRandomValues también funciona al probar desde la red local.
  const hex = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/u, '$1-$2-$3-$4-$5')
}

// El pad elegido tiene prioridad. El que estaba escrito solo se guarda aparte si el renglón ya no está.
function withPad(song, keptPad) {
  return { ...song, pad: song.pad || (writtenPad(song.source) ? '' : keptPad) }
}

export default function SongEditor({ id, tones, onClose, onSessionChange, onImportSaved }) {
  const [song, setSong] = useState(null)
  const [document, setDocument] = useState(null)
  const [preview, setPreview] = useState(null)
  const [editableRows, setEditableRows] = useState([])
  const [reading, setReading] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [sourceExpanded, setSourceExpanded] = useState(false)
  const [dirty, setDirty] = useState(false)
  // Pad que estaba escrito en la hoja al abrirla. Se conserva si después se borra ese renglón.
  const [keptPad, setKeptPad] = useState('')
  // El mismo ID en cada intento evita duplicar la canción si se repite el guardado.
  const [newSongId] = useState(createSongId)
  const dialog = useRef(null)
  const discardDialog = useRef(null)
  const originalFile = useRef(null)
  const editorScroll = useRef(null)
  const editedSong = song && withPad(song, keptPad)
  const aligned = song?.source.startsWith(alignedHeader)

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  useLayoutEffect(() => {
    if (sourceExpanded || editorScroll.current === null) return
    dialog.current.scrollTop = editorScroll.current
    editorScroll.current = null
  }, [sourceExpanded])

  // Pregunta antes de cerrar si hay cambios sin guardar.
  function requestClose() {
    if (pending) return
    if (!dirty) onClose()
    else if (!discardDialog.current.open) discardDialog.current.showModal()
  }

  function toggleSourceView() {
    if (!sourceExpanded) editorScroll.current = dialog.current.scrollTop
    setSourceExpanded(!sourceExpanded)
  }

  useEffect(() => {
    if (!id) return
    const controller = new AbortController()
    getSong(id, controller.signal).then((saved) => {
      setSong(saved)
      setKeptPad(writtenPad(saved.source))
    }).catch((error) => {
      if (controller.signal.aborted) return
      if (error.status === 401) onSessionChange(null)
      else setError(error.message)
    })
    return () => controller.abort()
  }, [id, onSessionChange])

  function loadDocument(event) {
    const file = event.currentTarget.files[0]
    event.currentTarget.value = ''
    if (file) return readDocument(file)
  }

  async function readDocument(selected) {
    setError('')
    setReading(true)
    setPending(true)
    try {
      const { file, format } = await prepareSongFile(selected)
      const draft = await importSongDocument(file, format)
      const imported = {
        ...song,
        title: draft.title || song?.title || file.name.replace(/\.[^.]+$/u, '').slice(0, 120),
        artist: draft.artist || song?.artist || '',
        tone: draft.tone ?? song?.tone ?? '',
        mode: draft.tone ? draft.mode : song?.mode ?? draft.mode,
        // Otro archivo para una canción nueva puede ser otra canción, así que empieza sin el pad anterior.
        pad: id ? song?.pad ?? '' : '',
        source: draft.source,
      }
      const importedPad = writtenPad(imported.source) || (id ? keptPad : '')
      setKeptPad(importedPad)
      // Conserva el archivo original en memoria durante la edición para poder releer la imagen.
      const image = format === 'png' || format === 'jpg' ? file : null
      setDocument({ name: file.name, chordCount: draft.chordCount, notice: draft.importNotice, image })
      setSong(imported)
      setDirty(true)
      setPreview(null)
      setEditableRows([])
      if (draft.importNotice && imported.tone) await loadPreview(withPad(imported, importedPad))
    } catch (error) {
      if (error.status === 401) onSessionChange(null)
      else setError(error.message)
    } finally {
      setReading(false)
      setPending(false)
    }
  }

  function updateSong(fields) {
    setSong((previous) => ({ ...previous, ...fields }))
    setDirty(true)
    setPreview(null)
    setError('')
  }

  function change(event) {
    // El marcador de columnas pertenece al formato almacenado, aunque el editor lo oculta.
    const { name, value } = event.target
    updateSong({ [name]: name === 'source' && aligned ? alignedHeader + value : value })
    if (name === 'source') setEditableRows([])
  }

  async function loadPreview(value, rescan = false) {
    const result = await previewSong(value, rescan)
    if (rescan) {
      setSong((current) => ({ ...current, source: result.rescannedSource ?? current.source }))
    }
    setPreview(result)
    setEditableRows(result.editableRows ?? [])
  }

  // Aplica al texto un acorde movido a mano, sin volver a consultar al servidor.
  function applyChordMove(index, moved) {
    const lines = song.source.slice(alignedHeader.length).split(/\r?\n/u)
    lines[index] = moved.line
    const content = lines.join('\n')
    if (content.length > sourceLimit) {
      setError('La letra y los acordes exceden el tamaño máximo de una canción.')
      return false
    }
    setSong({ ...song, source: alignedHeader + content })
    setDirty(true)
    setEditableRows((rows) => rows.map((row) => row.index === index ? { ...row, notes: moved.notes } : row))
    setPreview(null)
    setError('')
    return true
  }

  async function submit(event) {
    event.preventDefault()
    if (!song.tone) {
      setError('Elige la tonalidad original de la canción.')
      return
    }
    setPending(true)
    setError('')
    try {
      const action = event.nativeEvent.submitter?.value
      if (action === 'preview') {
        await loadPreview(editedSong, true)
      } else {
        if (id) await saveSong(id, editedSong)
        else {
          const saved = await saveNewSong(newSongId, editedSong)
          if (!Array.isArray(saved?.setlist?.songIds) || !Array.isArray(saved?.repertoire)) {
            throw new Error('El servidor guardó la canción, pero no confirmó la lista. Reinicia Iniciar-Ministros.cmd y vuelve a abrir la app.')
          }
          if (!saved.setlist.songIds.includes(saved.id)) throw new Error('La canción ya fue quitada de la lista.')
          onImportSaved(saved)
        }
        onClose()
      }
    } catch (error) {
      if (error.status === 401) onSessionChange(null)
      else setError(error.message)
    } finally {
      setPending(false)
    }
  }

  return (
    <dialog
      className="song-editor"
      ref={dialog}
      data-source-expanded={sourceExpanded || undefined}
      aria-labelledby={sourceExpanded ? 'editor-source-label' : 'editor-title'}
      onCancel={(event) => {
        event.preventDefault()
        if (sourceExpanded) setSourceExpanded(false)
        else requestClose()
      }}
      onClose={(event) => {
        // El navegador puede cerrar la ventana sin avisar si se repite Esc. Vuelve a mostrarla con los cambios.
        const element = event.currentTarget
        if (event.target !== element || !element.isConnected || element.open) return
        element.showModal()
        // La pregunta pudo abrirse antes y quedaría detrás del editor.
        discardDialog.current.close()
        requestClose()
      }}
    >
      <div className="panel-header">
        <h2 id="editor-title">{id ? 'Editar canción' : 'Añadir canción'}</h2>
        <button className="button button-quiet" onClick={requestClose} disabled={pending}>Cerrar</button>
      </div>
      {(!id || song) && (
        <div className="editor-form import-file">
          {id ? (
            <>
              <button type="button" className="button button-quiet" disabled={pending}
                onClick={() => originalFile.current?.click()}>Volver a leer el archivo original</button>
              <input ref={originalFile} type="file" accept={songFileAccept}
                onChange={loadDocument} disabled={pending} hidden />
            </>
          ) : (
            <label>Archivo de la canción
              <input type="file" accept={songFileAccept} onChange={loadDocument} disabled={pending} />
            </label>
          )}
          <div className="import-status">
            <p className="meta" role="status">
              {reading ? 'Leyendo el archivo…' : document
                ? `${document.name} · ${document.chordCount ? `${document.chordCount} acordes detectados` : 'No se detectaron acordes'}`
                : id ? 'Actualiza la letra y los acordes de esta canción al guardar.'
                  : 'Word (.docx), PDF, foto o captura de pantalla. Una canción por archivo.'}
            </p>
            {document?.image && (
              <IconButton icon="refresh" label="Repetir lectura de la imagen seleccionada" disabled={pending}
                onClick={() => readDocument(document.image)} />
            )}
          </div>
          {document?.notice && !reading && <p className="meta">{document.notice}</p>}
          {!song && (
            <button type="button" className="button button-quiet" disabled={pending} onClick={() => {
              setError('')
              setSong(blankSong)
            }}>Escribir la canción</button>
          )}
          {!document && !reading && <p className="meta">Si Gemini está configurado, las imágenes se envían a Google para la lectura.</p>}
        </div>
      )}
      {song ? (
        <form className="editor-form editor-song-form" onSubmit={submit}>
          <fieldset disabled={pending}>
            <label>Título
              <input name="title" value={song.title} onChange={change} maxLength={120} required />
            </label>
            <label>Artista o agrupación
              <input name="artist" value={song.artist ?? ''} onChange={change} maxLength={120} />
            </label>
            <label>Enlace de Spotify o YouTube (opcional)
              <input name="externalUrl" type="url" value={song.externalUrl ?? ''} onChange={change}
                maxLength={2048} placeholder="https://youtu.be/... o https://open.spotify.com/..." />
            </label>
            <div className="live-tone">
              <ChoiceGrid label="Tono original" title="Elegir tonalidad original"
                value={song.tone ? `${toSharpTone(song.tone)}:${song.mode}` : ''}
                valueLabel={song.tone ? formatSongKey(song.tone, song.mode) : 'Elegir'}
                groups={modes.map(([mode, label]) => ({ id: mode, label,
                  options: tones.map(({ id: tone }) => ({ value: `${tone}:${mode}`, label: formatSongKey(tone, mode) })) }))}
                onChange={(value) => {
                  const [tone, mode] = value.split(':')
                  updateSong({ tone, mode })
                }} />
              <CapoSelect value={song.capo} onChange={(capo) => updateSong({ capo })} />
              <ChoiceGrid label="Pad" title="Elegir el pad de fondo" value={editedSong.pad ? toSharpTone(editedSong.pad) : automaticPad}
                valueLabel={toSharpTone(songPad(editedSong)) || 'Según el tono'}
                options={[...tones.map(({ id: pad }) => ({ value: pad, label: pad })),
                  { value: automaticPad, label: 'Automático', wide: true, description: 'Usar la nota escrita en la hoja o la del tono' }]}
                onChange={(pad) => {
                  setKeptPad('')
                  updateSong({ pad: pad === automaticPad ? '' : pad })
                }} />
            </div>
            <div className="editor-source">
              <div className="editor-source-header">
                <label id="editor-source-label" htmlFor="editor-source">Letra y acordes</label>
                <IconButton icon={sourceExpanded ? 'collapse' : 'expand'}
                  label={sourceExpanded ? 'Volver al editor de la canción' : 'Ampliar letra y acordes'}
                  onClick={toggleSourceView} />
              </div>
              <span className="meta" id="editor-hint">Escribe los acordes en una fila sobre la letra o entre corchetes,
                como <code>[G]Canta al [D/F#]Señor</code>.</span>
              <textarea id="editor-source" name="source" autoCorrect="off" spellCheck={false} className={aligned ? 'aligned-source' : undefined} wrap={aligned ? 'off' : 'soft'} value={aligned ? song.source.slice(alignedHeader.length) : song.source} onChange={change} maxLength={sourceLimit} rows={8} required aria-describedby="editor-hint" />
            </div>
            {error && <p className="error" role="alert">{error}</p>}
            <div className="editor-actions">
              <button className="button button-main" value="save">Guardar canción</button>
              <button className="button button-quiet" value="preview">Vista previa</button>
            </div>
          </fieldset>
          {aligned && editableRows.length > 0 && (
            <ChordAlignment text={song.source.slice(alignedHeader.length)} rows={editableRows}
              file={document?.image} disabled={pending} onMove={applyChordMove} />
          )}
          {preview && <SongSheet song={preview} className="editor-preview" showFit />}
        </form>
      ) : (id || error) && (
        <p className={`editor-loading${error ? ' error' : ''}`} role={error ? 'alert' : 'status'}>{error || 'Cargando canción…'}</p>
      )}
      <dialog ref={discardDialog} className="remove-dialog" aria-labelledby="discard-song-title" aria-describedby="discard-song-message"
        onCancel={(event) => {
          event.preventDefault()
          event.stopPropagation()
          dismissDialog(discardDialog.current)
        }}
        onClose={(event) => event.stopPropagation()}>
        <h2 id="discard-song-title">¿Descartar los cambios?</h2>
        <p id="discard-song-message">Lo que escribiste o importaste en esta canción todavía no se ha guardado.</p>
        <div className="editor-actions">
          <button type="button" className="button button-quiet" onClick={() => dismissDialog(discardDialog.current)} autoFocus>Seguir editando</button>
          <button type="button" className="button button-danger" onClick={onClose}>Descartar</button>
        </div>
      </dialog>
    </dialog>
  )
}
