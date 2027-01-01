import { useState, type CSSProperties } from 'react'
import { garmentTone, resolveColor } from '../lib/colors'
import type { ClosetItem } from '../lib/types'
import { useStore } from '../store'
import { Garment } from './Garment'

/** 写真がない（または読み込めない）ときは、アイテムの色で塗ったシルエットを出す */
export function ItemImage({ item, eager = false }: { item: ClosetItem; eager?: boolean }) {
  const url = useStore().repo.imageUrl(item)
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const colors = (item.colors ?? []).map((c) => resolveColor(c).hex)
  const tile = colors[0] ? ({ '--tile': garmentTone(colors[0]).tile } as CSSProperties) : undefined
  return (
    <div className="item-image" style={tile}>
      {url && url !== failedUrl ? (
        <img
          src={url}
          alt=""
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailedUrl(url)}
        />
      ) : (
        <Garment category={item.category} colors={colors} fallback={item.name ?? ''} />
      )}
    </div>
  )
}
