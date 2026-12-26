// The app's screens, each with an error screen of its own, so one that fails leaves the others working.
import { useApp } from './app-store'
import { ClipsScreen as Clips } from './clips/ClipsScreen'
import { EditsView as Edits } from './EditsView'
import { guarded } from './ErrorScreen'
import { ProjectsHome as Home } from './ProjectsHome'
import { RecordView as Record } from './recording/RecordView'
import { Settings as SettingsPage } from './Settings'

export const Settings = guarded('Settings', SettingsPage, props => !props.open)
export const ProjectsHome = guarded('Home', Home, () => false)
export const RecordView = guarded('Record', Record, props => props.hidden)
export const EditsView = guarded('Edits', Edits, props => props.hidden)
export const ClipsScreen = guarded('Clips', Clips, () => useApp(state => state.settingsOpen || state.appTab !== 'clips'))
