import { useEffect, useState } from 'react'
import type { CaptionCue } from './captions'
import type { EditDocument, Media } from './edit-doc'
import { importedSpeech, sameSource } from './edit-workspace'

type Job = {
  edit: string
  source: Media
  automatic: boolean
  canceled: boolean
  started?: boolean
  cues?: CaptionCue[]
}
type Options = {
  doc: EditDocument | null
  automatic: boolean
  defer: boolean
  listen: (file: Media, progress: (fraction: number) => void, job: Job) => Promise<CaptionCue[] | null>
  stop: () => void
  accept: (job: Job, cues: CaptionCue[]) => void
  report: (message: string) => void
}

export function useEditSpeech({ doc, automatic, defer, listen, stop, accept, report }: Options) {
  const [queue, setQueue] = useState<Job[]>([])
  const [progress, setProgress] = useState({ job: null as Job | null, value: 0 })
  const head = queue[0]
  const enqueue = (edit: string, sources: Media[], auto: boolean) => {
    if (!sources.length) return
    setQueue(current => [...current, ...sources
      .filter(source => !current.some(j => j.edit === edit && j.source.id === source.id && j.source.path === source.path))
      .map(source => ({ edit, source, automatic: auto, canceled: false }))])
  }

  // One worker owns the speech engine. Removing a waiting item must never stop the active one.
  const cancel = (job: Job) => {
    job.canceled = true
    if (job.started && !job.cues) stop()
    setQueue(current => current.filter(entry => entry !== job))
  }

  useEffect(() => {
    if (!head) {
      setProgress(old => old.job ? { job: null, value: 0 } : old)
      return
    }
    if (!sameSource(doc, head.edit, head.source)) { cancel(head); return }
    if (head.cues) {
      // Don't invalidate a live AI draft or overwrite a concurrent import.
      if (defer) return
      accept(head, head.cues)
      setQueue(current => current.filter(j => j !== head))
      return
    }
    if (head.started || head.canceled) return
    head.started = true
    void listen(head.source, value => {
      if (!head.canceled) setProgress({ job: head, value })
    }, head).then(cues => {
      if (head.canceled) return
      if (!cues) {
        // One declined model download covers the rest of the automatic batch.
        setQueue(current => current.filter(j => j !== head && !(j.automatic && j.edit === head.edit)))
      } else if (!cues.length) {
        if (!head.automatic) report('No speech was heard in ' + head.source.name + '.')
        setQueue(current => current.filter(j => j !== head))
      } else {
        head.cues = cues
        setQueue(current => [...current])
      }
    }).catch(error => {
      if (!head.canceled) report(head.source.name + ': ' + String(error))
      setQueue(current => current.filter(j => j !== head))
    })
  }, [queue, doc, defer])

  const transcribing: Record<string, number> = {}
  for (const job of queue) {
    if (sameSource(doc, job.edit, job.source))
      transcribing[job.source.id] = job.cues ? 1 : job === progress.job ? progress.value : 0
  }
  return {
    transcribing,
    queueImports(previous: EditDocument | null, next: EditDocument) {
      if (automatic) enqueue(next.id, importedSpeech(previous, next), true)
    },
    transcribe(id: string) {
      const media = doc?.media.find(m => m.id === id)
      if (doc && media && media.kind !== 'image' && !media.transcript.length) enqueue(doc.id, [media], false)
    },
    cancelTranscribe(id: string) {
      const job = queue.find(j => j.edit === doc?.id && j.source.id === id)
      if (job) cancel(job)
    },
  }
}
