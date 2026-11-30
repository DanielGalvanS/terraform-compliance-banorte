import type { ResultadosMedidos } from '../model'

/**
 * Primera ejecución real, salida de `scripts/rendimiento/resumir.py`.
 *
 * Es una copia fija de la tabla de docs/rendimiento.md: no hay servicio que
 * corra las pruebas desde aquí. Si se repiten, se actualizan los dos lugares.
 */
export const resultadosMedidos: ResultadosMedidos = {
  fecha: '29 nov 2026',
  contexto: '29 nov 2026, 23:44 UTC · dev · 3 corridas por prueba',
  metricas: [
    {
      name: 'Latencia de red',
      value: '0.35 ms',
      runs: ['0.36', '0.35', '0.34'],
      targetLabel: '≤ 25 ms',
      cumple: true,
      achievedPercent: 100,
    },
    {
      name: 'Throughput',
      value: '0.96 Gbps',
      runs: ['0.92', '0.98', '0.98'],
      targetLabel: '≥ 7 Gbps',
      cumple: false,
      achievedPercent: 14,
    },
    {
      name: 'IOPS',
      value: '3 164',
      runs: ['3 211', '3 142', '3 138'],
      targetLabel: '≥ 12 000',
      cumple: false,
      achievedPercent: 26,
    },
    {
      name: 'Cloud SQL',
      value: '47.06 ms',
      runs: ['40.4', '48.07', '52.71'],
      targetLabel: '≤ 50 ms',
      cumple: true,
      achievedPercent: 100,
    },
    {
      name: 'Despliegue',
      value: '—',
      runs: [],
      targetLabel: '≤ 10 min',
      cumple: null,
      achievedPercent: 0,
    },
  ],
  condiciones: [
    { label: 'Zona', value: 'us-central1-a' },
    { label: 'Instancias', value: '2 × e2-micro, Debian 12' },
    { label: 'Disco', value: 'pd-balanced de 20 GB' },
    { label: 'Base de datos', value: 'Cloud SQL PostgreSQL 15, db-g1-small' },
    { label: 'Red', value: 'vm-mdc-dev-02 → vm-mdc-dev-01, misma subred' },
    {
      label: 'Lectura',
      value:
        'Throughput e IOPS quedan en el tope de e2-micro y pd-balanced 20 GB; el despliegue falta cronometrarlo.',
    },
  ],
}
