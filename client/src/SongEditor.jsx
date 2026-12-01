import { useEffect, useRef, useState } from 'react'
import { getSong, importSongDocument, previewSong, saveImportedSong, saveSong } from './api.js'
import CapoSelect from './CapoSelect.jsx'
import IconButton from './IconButton.jsx'
import SongSheet from './SongSheet.jsx'
import { formatSongKey } from './song-key.js'

const alignedHeader = '#!columnas\n'
const sourceLimit = 48_000
const modes = [['major', 'mayor'], ['minor', 'menor']]

export default function SongEditor({ id, tones, onClose, onSessionChange, onImportSaved }) {
  const [song, setSong] = useState(null)
  const [document, setDocument] = useState(null)
  const [preview, setPreview] = useState(null)
  const [reading, setReading] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const dialog = useRef(null)
  const aligned = song?.source.startsWith(alignedHeader)

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  useEffect(() => {
    if (!id) return
    const controller = new AbortController()
    getSong(id, controller.signal).then(setSong).catch((error) => {
      if (controller.signal.aborted) return
      if (error.status === 401) onSessionChange(null)
      else setError(error.message)
    })
    return () => controller.abort()
  }, [id, onSessionChange])

  function loadDocument(event) {
    const file = event.currentTarget.files[0]
    event.currentTarget.value = ''
    if (!file) return
    const extension = file.name.split('.').pop()?.toLowerCase()
    const format = extension === 'jpeg' ? 'jpg' : extension
    if (!['docx', 'pdf', 'png', 'jpg'].includes(format) || file.size > 10 * 1024 * 1024) {
      setError('Selecciona un archivo .docx, PDF, PNG o JPG de hasta 10 MB.')
      return
    }
    return readDocument(file, format)
  }

  async function readDocument(file, format) {
    setError('')
    setReading(true)
    setPending(true)
    try {
      const draft = await importSongDocument(file, format)
      const imported = {
        ...song,
        title: draft.title || song?.title || file.name.replace(/\.[^.]+$/u, '').slice(0, 120),
        artist: draft.artist || song?.artist || '',
        tone: draft.tone ?? song?.tone ?? '',
        mode: draft.tone ? draft.mode : song?.mode ?? draft.mode,
        source: draft.source,
      }
      // Conserva el archivo original en memoria durante la edición para poder releer la imagen.
      const image = format === 'png' || format === 'jpg' ? { file, format } : null
      setDocument({ id: draft.importId, name: file.name, chordCount: draft.chordCount, notice: draft.importNotice, image })
      setSong(imported)
      setPreview(null)
      if (draft.importNotice && imported.tone) setPreview(await previewSong(imported))
    } catch (error) {
      if (error.status === 401) onSessionChange(null)
      else setError(error.message)
    } finally {
      setReading(false)
      setPending(false)
    }
  }

  function change(event) {
    // El marcador de columnas pertenece al formato almacenado, aunque el editor lo oculta.
    const { name, value } = event.target
    const updated = name === 'capo' ? Number(value) : value
    if (name === 'key') {
      const [tone, mode] = value.split(':')
      setSong((previous) => ({ ...previous, tone, mode }))
    } else {
      setSong((previous) => ({ ...previous, [name]: name === 'source' && aligned ? alignedHeader + value : updated }))
    }
    setPreview(null)
    setError('')
  }

  async function submit(event) {
    event.preventDefault()
    setPending(true)
    setError('')
    try {
      if (event.nativeEvent.submitter?.value === 'preview') {
        setPreview(await previewSong(song))
      } else {
        if (id) await saveSong(id, song)
        else {
          const saved = await saveImportedSong(document.id, song)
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
      aria-labelledby="editor-title"
      onCancel={(event) => {
        event.preventDefault()
        if (!pending) onClose()
      }}
    >
      <div className="panel-header">
        <h2 id="editor-title">{id ? 'Editar canción' : 'Importar canción'}</h2>
        <button className="button button-quiet" onClick={onClose} disabled={pending}>Cerrar</button>
      </div>
      {(!id || song) && (
        <div className="editor-form import-file">
          <label>{id ? 'Volver a leer el archivo original' : 'Archivo de la canción'}
            <input type="file" accept=".docx,.pdf,.png,.jpg,.jpeg" onChange={loadDocument} disabled={pending} />
          </label>
          <div className="import-status">
            <p className="meta" role="status">
              {reading ? 'Leyendo el archivo…' : document
                ? `${document.name} · ${document.chordCount ? `${document.chordCount} acordes detectados` : 'No se detectaron acordes'}`
                : id ? 'Actualiza la letra y los acordes de esta canción al guardar.'
                  : 'Word (.docx), PDF, PNG o JPG. Hasta 10 MB y una canción por archivo.'}
            </p>
            {document?.image && (
              <IconButton icon="refresh" label="Volver a leer la imagen" disabled={pending}
                onClick={() => readDocument(document.image.file, document.image.format)} />
            )}
          </div>
          {document?.notice && !reading && <p className="meta">{document.notice}</p>}
          {!document && !reading && <p className="meta">Si Gemini está configurado, las imágenes se envían a Google para la lectura.</p>}
        </div>
      )}
      {song ? (
        <form className="editor-form" onSubmit={submit}>
          <fieldset disabled={pending}>
            <label>Título
              <input name="title" value={song.title} onChange={change} maxLength={120} required />
            </label>
            <label>Artista o agrupación
              <input name="artist" value={song.artist ?? ''} onChange={change} maxLength={120} />
            </label>
            <div className="editor-tone">
              <label>Tonalidad original
                <select name="key" value={song.tone ? `${song.tone}:${song.mode}` : ''} onChange={change} required>
                  {!song.tone && <option value="">Selecciona el tono</option>}
                  {tones.flatMap(({ id: tone }) => modes.map(([mode, label]) => {
                    const value = `${tone}:${mode}`
                    return <option key={value} value={value}>{id ? formatSongKey(tone, mode) : `${tone} ${label}`}</option>
                  }))}
                </select>
              </label>
              <label>Traste del capo
                <CapoSelect value={song.capo} onChange={change} />
              </label>
            </div>
            <label>Letra y acordes
              <span className="meta" id="editor-hint">{aligned
                ? 'Puedes corregir la letra y mover los acordes con espacios. Coloca los acordes encima de su línea de letra.'
                : <>Pon el acorde justo antes de la sílaba, como <code>[G]Canta al [D/F#]Señor</code>. Usa <code>{'{Coro}'}</code> en su propia línea para marcar una sección.</>}</span>
              <textarea name="source" className={aligned ? 'aligned-source' : undefined} wrap={aligned ? 'off' : 'soft'} value={aligned ? song.source.slice(alignedHeader.length) : song.source} onChange={change} maxLength={sourceLimit} rows={8} required aria-describedby="editor-hint" />
            </label>
            {error && <p className="error" role="alert">{error}</p>}
            <div className="editor-actions">
              <button className="button button-main" value="save">{id ? 'Guardar canción' : 'Agregar a proyección'}</button>
              <button className="button button-quiet" value="preview">Vista previa</button>
            </div>
          </fieldset>
          {preview && <SongSheet song={preview} className="editor-preview" showFit />}
        </form>
      ) : (id || error) && (
        <p className={`editor-loading${error ? ' error' : ''}`} role={error ? 'alert' : 'status'}>{error || 'Cargando canción…'}</p>
      )}
    </dialog>
  )
}
