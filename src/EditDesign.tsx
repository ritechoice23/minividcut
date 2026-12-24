import { useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react'
import { LayerProperties } from './DesignMenu'
import { useDesignImages } from './DesignPreview'
import { designLayerName, reorderDesignLayer, type DesignLayer } from './design-layers'
import { DESIGN_IMAGE_ACCEPT, importDesignImage } from './design-assets'

export function EditDesign({
  layers,
  change,
  finish,
}: {
  layers: DesignLayer[]
  change: (layers: DesignLayer[], key?: string) => void
  finish: () => void
}) {
  const { missing } = useDesignImages(layers)
  const [selected, select] = useState<string>()
  const [error, report] = useState('')
  const picker = useRef<HTMLInputElement>(null)
  const latest = useRef(layers)
  latest.current = layers
  const active = layers.find((layer) => layer.id === selected)
  async function replace(file: File) {
    if (active?.kind !== 'image') return
    report('')
    try {
      const asset = await importDesignImage(file)
      if (!picker.current || latest.current !== layers) return
      change(layers.map((layer) => (layer === active ? { ...layer, ...asset } : layer)))
    } catch (error) {
      report(error instanceof Error ? error.message : String(error))
    }
  }
  return (
    <div className="edit-design" onBlur={finish}>
      <p className="edit-hint">Text, images and shapes that came with this short. The top one covers the others.{missing.size ? ' An image is missing.' : ''}</p>
      <input
        hidden
        type="file"
        ref={picker}
        accept={DESIGN_IMAGE_ACCEPT}
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void replace(file)
        }}
      />
      {error && <p role="alert">{error}</p>}
      {[...layers].reverse().map((layer, index) => {
        const name = designLayerName(layer)
        const expanded = layer === active
        return (
          <div key={layer.id} className="design-layer">
            <button
              className="design-layer-toggle"
              aria-expanded={expanded}
              onClick={() => select(expanded ? undefined : layer.id)}
            >
              <span className="design-layer-name">{name}</span>
              <small>{layer.kind}</small>
            </button>
            {expanded && (
              <div className="design-properties">
                <LayerProperties
                  layer={layer}
                  disabled={false}
                  missing={layer.kind === 'image' && missing.has(layer.assetId)}
                  onReplace={() => picker.current?.click()}
                  onChange={(next) =>
                    change(
                      layers.map((l) => (l === layer ? next : l)),
                      'design-' + layer.id,
                    )
                  }
                />
                <div className="design-layer-actions">
                  <button
                    className="icon-button compact"
                    aria-label="Move layer forward"
                    disabled={index === 0}
                    onClick={() => change(reorderDesignLayer(layers, layer.id, 1))}
                  >
                    <ArrowUp size={15} />
                  </button>
                  <button
                    className="icon-button compact"
                    aria-label="Move layer backward"
                    disabled={index === layers.length - 1}
                    onClick={() => change(reorderDesignLayer(layers, layer.id, -1))}
                  >
                    <ArrowDown size={15} />
                  </button>
                  <button
                    className="icon-button compact design-remove"
                    aria-label="Remove design layer"
                    onClick={() => change(layers.filter((l) => l !== layer))}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
