import type { CSSProperties } from 'react'
import { garmentTone } from '../lib/colors'

const TOPS =
  'M44 18 30 24C24 27 21 32 19 40L10 84 22 88 32 54V104H88V54L98 88 110 84 101 40C99 32 96 27 90 24L76 18 60 30Z'
const OUTER =
  'M46 12 32 18C26 21 23 26 22 33L13 80 25 83 33 50 29 112H91L87 50 95 83 107 80 98 33C97 26 94 21 88 18L74 12 60 22Z'
const BOTTOMS = 'M38 12H82L87 50 77 110H64L60 44 56 110H43L33 50Z'
const SHOES =
  'M16 50C16 44 20 42 26 43 32 46 38 45 42 38L48 34C52 42 62 54 76 60 92 64 106 66 108 78V82H14C13 72 17 62 16 50Z'

const SHADE = 'url(#garment-shade)'

/** 全シルエット共通の陰影。画面に1つだけ置く */
export function GarmentDefs() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
      <defs>
        <linearGradient id="garment-shade" x1="0" x2="1" y1="0" y2=".25">
          <stop offset="0" stopColor="#000" stopOpacity=".13" />
          <stop offset=".3" stopColor="#fff" stopOpacity=".1" />
          <stop offset=".62" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity=".2" />
        </linearGradient>
      </defs>
    </svg>
  )
}

const SHAPES = new Map([
  [
    'tops',
    <>
      <path className="g-main" d={TOPS} />
      <path fill={SHADE} d={TOPS} />
      <path className="g-sub" d="M44 18 50 13H70L76 18 68 34 60 26 52 34Z" />
      <path fill="rgb(0 0 0 / .12)" d="M50 13H70L60 26Z" />
      <path
        className="g-line"
        d="M60 28V104M32 54 34 34M88 54 86 34M11.5 77 24 81M108.5 77 96 81M69 50H82V63L75.5 66 69 63Z"
      />
    </>,
  ],
  [
    'outer',
    <>
      <path className="g-main" d={OUTER} />
      <path fill={SHADE} d={OUTER} />
      <path fill="rgb(0 0 0 / .38)" d="M46 12Q60 18 74 12L60 40Z" />
      <path className="g-sub" d="M46 12 40 26 46 32 43 36 60 62 77 36 74 32 80 26 74 12 60 40Z" />
      <path
        className="g-line"
        d="M60 62V112M37 79 50 81M83 79 70 81M33 50 35 32M87 50 85 32M54 70h.01M66 70h.01M54 86h.01M66 86h.01"
      />
    </>,
  ],
  [
    'bottoms',
    <>
      <path className="g-main" d={BOTTOMS} />
      <path fill={SHADE} d={BOTTOMS} />
      <path
        className="g-line"
        d="M37.5 19H82.5M60 12V44M60 34Q66 33 66 19M48 26 50 108M72 26 70 108M36 32 44 19M84 32 76 19M46 12V19M74 12V19"
      />
    </>,
  ],
  [
    'shoes',
    <>
      <path className="g-main" d="M38 42C40 34 45 27 51 27L56 40 50 46Z" />
      <path className="g-main" d={SHOES} />
      <path fill={SHADE} d={SHOES} />
      <path className="g-sub" d="M16 50C16 44 20 42 26 43L27 58 16 60Z" />
      <path className="g-sole" d="M12 79H110C112 89 108 93 102 93H20C13 93 11 89 12 79Z" />
      <path
        className="g-line"
        d="M82 62C91 66 92 73 90 79M42 42C48 56 60 66 74 70L70 79M27 58 30 79M45 47 53 42M51 54 59 48M58 60 65 53M67 65 72 58"
      />
    </>,
  ],
])

/** 写真の代わりに出す、カテゴリ別のシルエット。1色目で塗り、2色目は襟などに使う */
export function Garment({
  category,
  colors,
  fallback,
}: {
  category: string
  colors: (string | null)[]
  fallback: string
}) {
  const shape = SHAPES.get(category)
  if (!shape) {
    return (
      <span className="garment-letter" aria-hidden="true">
        {[...fallback][0] ?? '?'}
      </span>
    )
  }
  const main = colors[0] ?? '#fbfaf7'
  const style = {
    '--g-main': main,
    '--g-sub': colors[1] ?? `color-mix(in srgb, ${main} 88%, #000)`,
    '--g-line': garmentTone(main).dark ? 'rgb(255 255 255 / .3)' : 'rgb(20 20 25 / .28)',
  } as CSSProperties
  return (
    <svg
      className="garment"
      viewBox={category === 'shoes' ? '6 20 108 78' : '0 0 120 120'}
      style={style}
      aria-hidden="true"
    >
      {shape}
    </svg>
  )
}
