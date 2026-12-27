import { Component, type ComponentType, type ErrorInfo, type ReactNode } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { confirm } from '@tauri-apps/plugin-dialog'
import { settleWork } from './closing'
import { copyProblems, noteProblem, reportProblems } from './problems'

async function reload() {
  const busy = isTauri() && await invoke<string | null>('app_busy').catch(() => null)
  if (busy && !await confirm('A recording, live stream or export is still running. Reloading can interrupt it.', {
    title: 'Reload MiniVidCut?', kind: 'warning', okLabel: 'Reload anyway', cancelLabel: 'Wait',
  })) return
  await settleWork(3000)
  window.location.reload()
}

type Props = {
  /** The part of the app this stands around, as the person knows it. */
  name: string
  /** Fails without a word while its screen is not the one shown. */
  hidden?: boolean
  children: ReactNode
}
type State = { failed: boolean; notice: string }

/** Stands around a part of the app. When it fails to draw, this takes its place and the rest goes on. */
export class ErrorScreen extends Component<Props, State> {
  state: State = { failed: false, notice: '' }

  static getDerivedStateFromError(): State { return { failed: true, notice: '' } }

  componentDidCatch(error: unknown, info: ErrorInfo) { noteProblem(this.props.name, error, info.componentStack ?? '') }

  render() {
    if (!this.state.failed) return this.props.children
    if (this.props.hidden) return null
    return <section className="error-screen" role="alert">
      <h1>Something went wrong in {this.props.name}</h1>
      <p>Everything already saved is still there. Try again, and if this comes back, reload the app.</p>
      <div className="error-screen-actions">
        <button className="button primary" onClick={() => this.setState({ failed: false, notice: '' })}>Try again</button>
        <button className="button outline" onClick={() => void reload()}>Reload MiniVidCut</button>
        <button className="button outline" onClick={() => void reportProblems(`Something went wrong in ${this.props.name}`).catch(
          () => this.setState({ notice: 'Could not read the details.' }),
        )}>Send a report</button>
        <button className="button ghost" onClick={() => void copyProblems().then(
          () => this.setState({ notice: 'Copied. The details can include file names, so read them before you share them.' }),
          () => this.setState({ notice: 'Could not copy the details.' }),
        )}>Copy details</button>
      </div>
      <p role="status">{this.state.notice}</p>
    </section>
  }
}

/** The same view with an error screen of its own. `useHidden` says when it is not the one shown. */
export function guarded<P extends object>(name: string, View: ComponentType<P>, useHidden: (props: P) => boolean) {
  return function Guarded(props: P) {
    return <ErrorScreen name={name} hidden={useHidden(props)}><View {...props} /></ErrorScreen>
  }
}
