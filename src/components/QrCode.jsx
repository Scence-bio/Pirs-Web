import { useMemo } from 'react'
import { qrMatrix, qrPath } from '../lib/qr'

// Scanners need four light modules around the code.
const QUIET_ZONE = 4

/** `url` as a QR code: dark plum on white, sharp at any size. */
export default function QrCode({ url, label }) {
  const code = useMemo(() => {
    try {
      const matrix = qrMatrix(url)
      return { size: matrix.length + QUIET_ZONE * 2, path: qrPath(matrix, QUIET_ZONE) }
    } catch {
      return null
    }
  }, [url])

  if (!code) return null
  return (
    <svg
      className="qr-code"
      viewBox={`0 0 ${code.size} ${code.size}`}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
    >
      <rect width={code.size} height={code.size} fill="#ffffff" />
      <path d={code.path} fill="#1b0818" />
    </svg>
  )
}
