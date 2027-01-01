export const MAX_EDGE = 1200

export function fitWithin(width: number, height: number, maxEdge = MAX_EDGE) {
  const scale = Math.min(1, maxEdge / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

/** 長辺 1200px の JPEG に描き直す。再エンコードにより EXIF（位置情報など）は残らない */
export async function toUploadJpeg(file: Blob): Promise<Blob> {
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    try {
      await img.decode()
    } catch {
      throw new Error('この画像は読み込めませんでした。JPEGかPNGの画像を選んでください。')
    }
    const { width, height } = fitWithin(img.naturalWidth, img.naturalHeight)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('画像を変換できませんでした。')
    ctx.fillStyle = '#ffffff' // 透過PNGの背景が黒くならないように
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(img, 0, 0, width, height)
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.85),
    )
    if (!blob) throw new Error('画像を変換できませんでした。')
    return blob
  } finally {
    URL.revokeObjectURL(url)
  }
}
