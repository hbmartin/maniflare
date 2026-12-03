import { useInstance } from 'web/lib/instance'

export const Footer = () => {
  const { name } = useInstance()
  return (
    <footer
      role="contentinfo"
      className="text-ink-400 mb-4 mt-8 w-full text-center text-sm"
    >
      {name}
    </footer>
  )
}
