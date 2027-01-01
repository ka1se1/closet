import { useState, type ReactNode } from 'react'
import { safeHttpUrl } from '../lib/format'
import { hasMine, hasSite, storedSitePath, type ImageSource, type ItemImages } from '../lib/itemImages'
import type { ItemLook } from '../lib/types'
import { ItemImage } from './ItemImage'

type Props = {
  images: ItemImages
  /** 保存済みの画像を表示できないときの、シルエットの形と色 */
  look: Pick<ItemLook, 'name' | 'category' | 'colors'>
  onChoose: (source: ImageSource) => void
  onRemove: (source: ImageSource) => void
}

/** 「自分の写真」と「サイトの画像」を並べ、タップでメインを選ぶ */
export function ImageChoices({ images, look, onChoose, onRemove }: Props) {
  const { photo, storedPhoto, main } = images
  const stored = (image_path: string) => (
    <ItemImage item={{ ...look, image_path, image_url: null }} />
  )
  const siteUrl = safeHttpUrl(images.siteUrl)
  const sitePath = storedSitePath(images)

  const slot = (
    source: ImageSource,
    label: string,
    empty: string,
    image: ReactNode,
    removeLabel: string,
  ) => (
    <li>
      {image ? (
        <>
          <button
            type="button"
            className="image-choice"
            aria-pressed={main === source}
            aria-label={`${label}をメインにする`}
            onClick={() => onChoose(source)}
          >
            {image}
            {main === source && <span className="image-badge">メイン</span>}
            <span className="image-label">{label}</span>
          </button>
          <button
            type="button"
            className="button button-quiet image-remove"
            onClick={() => onRemove(source)}
          >
            {removeLabel}
          </button>
        </>
      ) : (
        <div className="image-choice">
          <div className="item-image image-empty">{empty}</div>
          <span className="image-label">{label}</span>
        </div>
      )}
    </li>
  )

  return (
    <ul className="image-choices">
      {slot(
        'mine',
        !photo && storedPhoto ? '自分の写真（保存済み）' : '自分の写真',
        '未選択',
        hasMine(images) &&
          (photo ? (
            <div className="item-image">
              <img src={photo.preview} alt="" />
            </div>
          ) : (
            stored(storedPhoto!)
          )),
        photo && storedPhoto ? '選択を取り消す' : '自分の写真を外す',
      )}
      {slot(
        'site',
        'サイトの画像',
        '下のURLから追加',
        hasSite(images) && (sitePath ? stored(sitePath) : <LinkedImage url={siteUrl!} />),
        'サイトの画像を外す',
      )}
    </ul>
  )
}

function LinkedImage({ url }: { url: string }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  if (url === failedUrl) return <div className="item-image image-empty">表示できない画像です</div>
  return (
    <div className="item-image">
      <img
        key={url}
        src={url}
        alt=""
        referrerPolicy="no-referrer"
        onError={() => setFailedUrl(url)}
      />
    </div>
  )
}
