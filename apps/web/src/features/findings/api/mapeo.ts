import type { HallazgoApi } from '@/shared/api'
import type { Finding } from '../model'

/**
 * Traduce un hallazgo de la API al modelo de la pantalla.
 *
 * Existe para que el contrato de la API y el modelo del frontend puedan
 * evolucionar por separado. Sin esta capa, cada renombrado de un campo en la
 * API obligaría a tocar componentes.
 */
export function desdeApi(hallazgo: HallazgoApi): Finding {
  const detalle = hallazgo.detalle
  const marco = detalle?.controlViolado.codigo.split(' ').slice(0, -1).join(' ')

  return {
    id: hallazgo.id,
    severity: hallazgo.severidad,
    title: hallazgo.titulo,
    resource: hallazgo.recurso,
    ...(hallazgo.control === null ? {} : { catalogControl: hallazgo.control }),
    framework: marco || sinMarco(hallazgo),
    control: detalle?.controlViolado.codigo.split(' ').at(-1) ?? hallazgo.control ?? 'Sin control',
    controlNote: notaDeControl(hallazgo, marco),
    origin: hallazgo.origen,
    environment: hallazgo.ambiente,
    state: hallazgo.estado,
    detectedAtLabel: new Date(hallazgo.detectadoEn).toLocaleString('es-MX', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }),
    ...(hallazgo.excepcion === null
      ? {}
      : { exception: { code: hallazgo.excepcion.codigo, expiresOn: hallazgo.excepcion.venceEl } }),
    violatedControl: {
      code: detalle?.controlViolado.codigo ?? hallazgo.control ?? 'Sin control del catálogo',
      // Sin detalle, el enunciado es el título del control: el mensaje de la
      // compuerta ya va en «Evidencia» y repetirlo aquí no añade nada.
      statement: detalle?.controlViolado.enunciado ?? hallazgo.titulo,
      equivalents: detalle?.controlViolado.equivalentes ?? [],
    },
    evidence: detalle?.evidencia ?? hallazgo.mensaje,
    // Solo si la API manda el detalle. Antes se rellenaba con el mensaje de la
    // compuerta y «Confianza: 0 % · Conftest», que parecía una explicación del
    // agente sin serlo.
    ...(detalle === undefined
      ? {}
      : {
          explanation: {
            text: detalle.explicacion.texto,
            confidencePercent: detalle.explicacion.confianza,
            engine: detalle.explicacion.motor,
          },
          remediation: {
            removed: detalle.remediacion.quitadas,
            added: detalle.remediacion.anadidas,
          },
        }),
  }
}

/** Qué poner donde iría el marco cuando el hallazgo no trae uno. */
function sinMarco(hallazgo: HallazgoApi): string {
  if (hallazgo.control !== null) return 'Catálogo de controles'
  return hallazgo.origen === 'Evento' ? 'Registro de auditoría' : 'Sin política codificada'
}

/** El texto pequeño de la columna «Control / marco». */
function notaDeControl(hallazgo: HallazgoApi, marco: string | undefined): string {
  if (marco) return hallazgo.detalle?.controlViolado.codigo ?? marco
  if (hallazgo.control !== null) return 'Catálogo de controles'
  // Un cambio hecho a mano no viola un control del catálogo: lo detecta el
  // registro de auditoría, no una política.
  return hallazgo.origen === 'Evento'
    ? 'Cambio hecho fuera de Terraform'
    : 'Ninguna política lo cubre'
}
