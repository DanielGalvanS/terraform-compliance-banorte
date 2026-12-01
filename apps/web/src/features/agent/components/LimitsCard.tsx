import { Card, CardHeader, Icon } from '@/shared/ui'

export function LimitsCard({ limits }: { limits: string[] }) {
  return (
    <Card>
      <CardHeader
        title="Límites que impone el código"
        subtitle="No dependen del prompt; la API los vuelve a comprobar"
        aside={<Icon name="lock" />}
      />
      <ol className="limit-list">
        {limits.map((limit) => (
          <li key={limit}>{limit}</li>
        ))}
      </ol>
    </Card>
  )
}
