import type { ReactNode } from 'react'

function Icon({
  children,
  size = 24,
  fill = 'none',
}: {
  children: ReactNode
  size?: number
  fill?: string
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={fill}
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

export const HangerIcon = () => (
  <Icon>
    <path d="M12 9V8a2.2 2.2 0 1 0-2.2-2.2M12 9l9 7.2a1.3 1.3 0 0 1-.8 2.3H3.8a1.3 1.3 0 0 1-.8-2.3z" />
  </Icon>
)
export const OutfitIcon = () => (
  <Icon>
    <path d="M9 4 4 6.5 2.5 11l3.5 1v8h12v-8l3.5-1L20 6.5 15 4a3 3 0 0 1-6 0z" />
  </Icon>
)
export const PlusIcon = () => (
  <Icon>
    <path d="M12 5v14M5 12h14" />
  </Icon>
)
export const PersonIcon = () => (
  <Icon>
    <circle cx="12" cy="8" r="3.8" />
    <path d="M4.5 20.5c.8-4 3.8-6 7.5-6s6.7 2 7.5 6" />
  </Icon>
)
export const CalendarIcon = () => (
  <Icon>
    <path d="M4 6.5h16V20H4zM4 10.5h16M8 4v4M16 4v4M9 15l2.2 2.2L15 13.5" />
  </Icon>
)
export const SearchIcon = () => (
  <Icon size={20}>
    <circle cx="10.5" cy="10.5" r="6.5" />
    <path d="m15.5 15.5 5 5" />
  </Icon>
)
export const BackIcon = () => (
  <Icon>
    <path d="m15 5-7 7 7 7" />
  </Icon>
)
export const CloseIcon = ({ size = 16 }: { size?: number }) => (
  <Icon size={size}>
    <path d="m6 6 12 12M18 6 6 18" />
  </Icon>
)
export const CheckIcon = () => (
  <Icon size={16}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </Icon>
)
/** 大きさは置き場所ごとに CSS で決める */
export const HeartIcon = ({ filled }: { filled: boolean }) => (
  <Icon fill={filled ? 'currentColor' : 'none'}>
    <path d="M12 20S4 15 4 9.2a4.2 4.2 0 0 1 8-1.8 4.2 4.2 0 0 1 8 1.8C20 15 12 20 12 20z" />
  </Icon>
)
