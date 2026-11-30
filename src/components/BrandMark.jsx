/** App mark: RTL ؟ + gold correct badge (favicon / PWA identity). */
export default function BrandMark({ className = '' }) {
  return (
    <img
      className={`brand-mark-img ${className}`.trim()}
      src={`${import.meta.env.BASE_URL}favicon.svg`}
      width={38}
      height={38}
      alt=""
      decoding="async"
      draggable={false}
    />
  )
}
