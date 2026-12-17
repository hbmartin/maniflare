// The image comes from api.qrserver.com, which so sees the URL: never use it
// for a URL that works as a secret, like a manalink's.
export function QRCode(props: {
  url: string
  /** What scanning it does, for a screen reader: not the URL itself. */
  label: string
  className?: string
  width?: number
  height?: number
}) {
  const { url, label, className, width = 200, height = 200 } = props

  // url-encode the url
  const urlEncoded = encodeURIComponent(url)

  const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=${width}x${height}&data=${urlEncoded}`

  return <img src={qrUrl} width={width} height={height} className={className} alt={label} />
}
