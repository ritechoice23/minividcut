import type { DesignAsset } from './design-layers'

export const DESIGN_IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp'
const MAX_IMAGE_BYTES = 12 * 1024 * 1024
const MAX_IMAGE_EDGE = 8192
const MAX_IMAGE_PIXELS = 24_000_000
const OUTPUT_EDGE = 1920
const STORE = 'images'
type StoredImage = { blob: Blob; width: number; height: number }
let connection: Promise<IDBDatabase> | undefined

function database(): Promise<IDBDatabase> {
  connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('minividcut-design', 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => { db.close(); connection = undefined }
      resolve(db)
    }
    request.onerror = () => reject(request.error)
  }).catch(error => {
    connection = undefined
    throw error
  })
  return connection
}

function save(db: IDBDatabase, id: string, image: StoredImage): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, 'readwrite')
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error)
    transaction.objectStore(STORE).put(image, id)
  })
}

export async function loadDesignImage(id: string, maxEdge = OUTPUT_EDGE): Promise<ImageBitmap> {
  const db = await database()
  const image = await new Promise<StoredImage | undefined>((resolve, reject) => {
    const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(id)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  if (!(image?.blob instanceof Blob)) throw new Error('Image missing.')
  const { blob, width, height } = image
  if (Math.max(width, height) <= maxEdge) return createImageBitmap(blob)
  return createImageBitmap(blob, width >= height
    ? { resizeWidth: maxEdge, resizeQuality: 'high' }
    : { resizeHeight: maxEdge, resizeQuality: 'high' })
}

export async function importDesignImage(file: File): Promise<DesignAsset> {
  if (file.size < 12 || file.size > MAX_IMAGE_BYTES) throw new Error('Choose an image under 12 MB.')
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  const begins = (...bytes: number[]) => bytes.every((byte, index) => byte === header[index])
  const png = begins(137, 80, 78, 71, 13, 10, 26, 10)
  const jpeg = begins(255, 216, 255)
  const webp = begins(82, 73, 70, 70) && String.fromCharCode(...header.slice(8)) === 'WEBP'
  if (!png && !jpeg && !webp) throw new Error('Choose a PNG, JPEG, or WebP image.')
  const original = file.slice(0, file.size, png ? 'image/png' : jpeg ? 'image/jpeg' : 'image/webp')
  const image = await createImageBitmap(original).catch(() => { throw new Error('Could not read this image.') })
  let stored: StoredImage
  try {
    const { width, height } = image
    if (!width || !height || width > MAX_IMAGE_EDGE || height > MAX_IMAGE_EDGE || width * height > MAX_IMAGE_PIXELS) {
      throw new Error('Choose an image no larger than 8192 pixels per side and 24 megapixels.')
    }
    const ratio = Math.min(1, OUTPUT_EDGE / Math.max(width, height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * ratio))
    canvas.height = Math.max(1, Math.round(height * ratio))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Could not open the image renderer.')
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(result => {
      if (result) resolve(result)
      else reject(new Error('Could not prepare this image.'))
    }, jpeg ? 'image/jpeg' : 'image/png', 0.96))
    stored = { blob, width: canvas.width, height: canvas.height }
  } finally {
    image.close()
  }
  const assetId = crypto.randomUUID()
  await save(await database(), assetId, stored).catch(() => { throw new Error('Could not save this image to the local draft.') })
  return { assetId, name: file.name.slice(0, 180) || 'Image' }
}
