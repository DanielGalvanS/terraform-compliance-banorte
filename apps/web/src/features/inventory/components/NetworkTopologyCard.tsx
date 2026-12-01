import { Badge, Card, CardHeader, Icon } from '@/shared/ui'
import type { NetworkTopology } from '../model'

/**
 * La red del ambiente dev. Se dibuja del código de Terraform, no del estado
 * en vivo de GCP, y el distintivo lo dice: nadie consulta aquí si la red está
 * arriba.
 */
export function NetworkTopologyCard({ topology }: { topology: NetworkTopology }) {
  return (
    <Card className="topology">
      <CardHeader
        title="Topología de red"
        subtitle={`${topology.environment} · ${topology.region}`}
        aside={<Badge tone="neutral">Según el código de main</Badge>}
      />
      <div className="network-map">
        <div className="internet-node">
          <Icon name="cloud" />
          Internet
        </div>
        <span className="connection horizontal one" />
        <div className="network-node gateway">
          <Icon name="arrow" />
          <strong>{topology.egress.name}</strong>
          <small>{topology.egress.detail}</small>
        </div>
        <span className="connection horizontal two" />
        <div className="vpc-box">
          <label>VPC · {topology.vpc.name}</label>
          <div className="subnet">
            <strong>{topology.vpc.subnet.name}</strong>
            <small>{topology.vpc.subnet.cidr}</small>
            <div className="subnet-workloads">
              {topology.vpc.workloads.map((workload) => (
                <span key={workload.name}>
                  <b>{workload.name}</b> {workload.detail}
                </span>
              ))}
            </div>
          </div>
          <div className="map-services">
            {topology.vpc.services.map((service) => (
              <span key={service}>{service}</span>
            ))}
          </div>
        </div>
        <span className="connection horizontal three" />
        <div className="vpn-node">
          <Icon name="lock" />
          <strong>{topology.admin.name}</strong>
          <small>{topology.admin.detail}</small>
        </div>
      </div>
    </Card>
  )
}
