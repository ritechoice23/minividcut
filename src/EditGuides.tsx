import { SOCIAL_ZONES, type Guide } from './edit-guides'

/** Draws the chosen guide over the stage. It never takes pointer events, so the picture underneath can still be dragged. */
export function EditGuides({ guide, portrait, centre }: { guide: Guide; portrait: boolean; centre?: { x: boolean; y: boolean } }) {
  return (
    <>
      {guide === 'safe' && <div className="studio-safe" />}
      {guide === 'social' && (portrait
        ? <>
          <div className="guide-zone" style={{ top: 0, left: 0, right: 0, height: SOCIAL_ZONES.top * 100 + '%' }}><span>Top bar</span></div>
          <div className="guide-zone" style={{ bottom: 0, left: 0, right: 0, height: SOCIAL_ZONES.bottom * 100 + '%' }}><span>Caption and buttons</span></div>
          <div className="guide-zone" style={{ top: SOCIAL_ZONES.top * 100 + '%', bottom: SOCIAL_ZONES.bottom * 100 + '%', right: 0, width: SOCIAL_ZONES.side * 100 + '%' }}><span>Like, share</span></div>
        </>
        : <div className="studio-safe" />)}
      {guide === 'thirds' && <>
        <div className="guide-line v" style={{ left: '33.333%' }} /><div className="guide-line v" style={{ left: '66.667%' }} />
        <div className="guide-line h" style={{ top: '33.333%' }} /><div className="guide-line h" style={{ top: '66.667%' }} />
      </>}
      {(guide === 'center' || centre?.x) && <div className={'guide-line v' + (centre?.x ? ' hit' : '')} style={{ left: '50%' }} />}
      {(guide === 'center' || centre?.y) && <div className={'guide-line h' + (centre?.y ? ' hit' : '')} style={{ top: '50%' }} />}
    </>
  )
}
