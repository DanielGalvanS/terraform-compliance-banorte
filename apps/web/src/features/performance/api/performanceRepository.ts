import { resultadosMedidos } from '../data/resultados'
import type { ResultadosMedidos } from '../model'

export const performanceRepository = {
  getResultadosMedidos: (): ResultadosMedidos => resultadosMedidos,
}
