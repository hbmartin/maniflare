import { Title } from 'web/components/widgets/title'

export function PageHeader(props: { children: string }) {
  return (
    <header className="pb-4 pt-4 lg:pt-6">
      <Title className="!mb-0">{props.children}</Title>
    </header>
  )
}
