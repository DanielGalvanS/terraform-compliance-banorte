import { useState, type FormEvent } from 'react'
import { Button, Icon } from '@/shared/ui'
import type { FiltroReporte } from '../api/reporte'
import type { ReportOptions } from '../model'

type ReportBuilderProps = {
  options: ReportOptions
  onGenerate: (filtro: FiltroReporte) => void
  /** Mientras se genera, el botón no acepta otro clic. */
  busy?: boolean
}

const INICIAL: FiltroReporte = { marco: '', ambiente: '', desde: '', hasta: '', formato: 'csv' }

export function ReportBuilder({ options, onGenerate, busy = false }: ReportBuilderProps) {
  const [filtro, setFiltro] = useState<FiltroReporte>(INICIAL)
  const cambiar = <K extends keyof FiltroReporte>(campo: K, valor: FiltroReporte[K]) =>
    setFiltro((actual) => ({ ...actual, [campo]: valor }))

  // La API rechaza un periodo invertido; mejor no dejar enviarlo.
  const periodoInvertido = filtro.desde !== '' && filtro.hasta !== '' && filtro.desde > filtro.hasta

  const enviar = (evento: FormEvent) => {
    evento.preventDefault()
    if (!periodoInvertido) onGenerate(filtro)
  }

  return (
    <form className="report-builder" onSubmit={enviar}>
      <div>
        <Icon name="evidence" />
        <span>
          <strong>Generar reporte de cumplimiento</strong>
          <small>
            {periodoInvertido
              ? '«Desde» no puede ser posterior a «hasta»'
              : 'Hallazgos, excepciones y evidencia del periodo'}
          </small>
        </span>
      </div>
      <label>
        Marco
        <select value={filtro.marco} onChange={(e) => cambiar('marco', e.target.value)}>
          <option value="">Todos</option>
          {options.frameworks.map((framework) => (
            <option key={framework}>{framework}</option>
          ))}
        </select>
      </label>
      <label>
        Ambiente
        <select
          value={filtro.ambiente}
          onChange={(e) => cambiar('ambiente', e.target.value as FiltroReporte['ambiente'])}
        >
          <option value="">Todos</option>
          {options.environments.map((environment) => (
            <option key={environment}>{environment}</option>
          ))}
        </select>
      </label>
      <label>
        Desde
        <input
          type="date"
          value={filtro.desde}
          max={filtro.hasta || undefined}
          onChange={(e) => cambiar('desde', e.target.value)}
        />
      </label>
      <label>
        Hasta
        <input
          type="date"
          value={filtro.hasta}
          min={filtro.desde || undefined}
          onChange={(e) => cambiar('hasta', e.target.value)}
        />
      </label>
      <label>
        Formato
        <select
          value={filtro.formato}
          onChange={(e) => cambiar('formato', e.target.value as FiltroReporte['formato'])}
        >
          <option value="csv">CSV</option>
          <option value="json">JSON</option>
        </select>
      </label>
      <Button variant="secondary" type="submit" icon="download" disabled={busy || periodoInvertido}>
        {busy ? 'Generando…' : 'Descargar reporte'}
      </Button>
    </form>
  )
}
