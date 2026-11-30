import type { CambioNube } from '../model/cambiosNube.ts'
import type { Hallazgo } from '../model/esquemas.ts'

/**
 * Lo que la API hace hacia fuera cuando detecta un cambio en GCP: avisar a
 * Slack y pedirle a GitHub que corra el drift. Son interfaces para que las
 * rutas no sepan de Slack ni de GitHub, y para probarlas sin red.
 *
 * Ninguno lanza: un aviso que falla se anota en el log y la API sigue. El
 * hallazgo ya quedó guardado; perder el aviso no debe perder el registro.
 */
export type Avisador = {
  cambioFueraDeTerraform(hallazgo: Hallazgo, cambio: CambioNube): Promise<boolean>
}

export type LanzadorDrift = {
  /** true si GitHub aceptó la petición. */
  lanzar(motivo: string): Promise<boolean>
}

type Fetch = typeof fetch
type Log = { warn(objeto: object, mensaje: string): void }

/** Escapa lo que Slack interpreta en mrkdwn: nadie puede meter @channel ni enlaces. */
export const escaparSlack = (texto: string) =>
  texto.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export function avisadorSlack(webhook: string, log: Log, pedir: Fetch = fetch): Avisador {
  return {
    async cambioFueraDeTerraform(hallazgo, cambio) {
      const lineas = [
        `:rotating_light: *Cambio fuera de Terraform en ${escaparSlack(hallazgo.ambiente)}* (${escaparSlack(hallazgo.severidad)})`,
        `• *Quién:* ${escaparSlack(cambio.quien)}`,
        `• *Qué:* \`${escaparSlack(cambio.metodo)}\``,
        `• *Recurso:* \`${escaparSlack(cambio.recurso)}\``,
        `• *Cuándo:* ${escaparSlack(cambio.cuando)}`,
        'Se lanzó la revisión de drift para confirmar qué quedó distinto del código. ' +
          'Si el cambio es correcto, debe entrar por PR; si no, se revierte con *Aplicar cambios*.',
      ]
      try {
        const respuesta = await pedir(webhook, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text: lineas.join('\n') }),
          signal: AbortSignal.timeout(10_000),
        })
        if (!respuesta.ok) log.warn({ estado: respuesta.status }, 'Slack rechazó el aviso')
        return respuesta.ok
      } catch (error) {
        // Sin la URL: es un secreto.
        log.warn({ error: (error as Error).name }, 'no se pudo avisar a Slack')
        return false
      }
    },
  }
}

/**
 * Pide a GitHub que corra drift.yml en main (workflow_dispatch).
 *
 * El token es de grano fino, solo con permiso de Actions sobre este
 * repositorio: puede lanzar workflows y nada más. No sobreescribe a nadie el
 * resultado: el workflow decide, y registra lo que encuentra.
 *
 * Una ráfaga de cambios (alguien edita cinco cosas seguidas) lanzaría cinco
 * revisiones iguales; con `pausa`, solo la primera.
 */
export function lanzadorGithub(
  opciones: { token: string; repositorio: string; workflow?: string; rama?: string; pausaMs?: number },
  log: Log,
  pedir: Fetch = fetch,
  ahora: () => number = Date.now,
): LanzadorDrift {
  const workflow = opciones.workflow ?? 'drift.yml'
  const rama = opciones.rama ?? 'main'
  const pausa = opciones.pausaMs ?? 2 * 60_000
  let ultimo = Number.NEGATIVE_INFINITY

  return {
    async lanzar(motivo) {
      if (ahora() - ultimo < pausa) return true
      try {
        const respuesta = await pedir(
          `https://api.github.com/repos/${opciones.repositorio}/actions/workflows/${workflow}/dispatches`,
          {
            method: 'POST',
            headers: {
              authorization: `Bearer ${opciones.token}`,
              accept: 'application/vnd.github+json',
              'x-github-api-version': '2022-11-28',
              'content-type': 'application/json',
            },
            body: JSON.stringify({ ref: rama }),
            signal: AbortSignal.timeout(10_000),
          },
        )
        if (respuesta.status !== 204) {
          log.warn({ estado: respuesta.status, motivo }, 'GitHub no aceptó lanzar el drift')
          return false
        }
        ultimo = ahora()
        return true
      } catch (error) {
        log.warn({ error: (error as Error).name, motivo }, 'no se pudo lanzar el drift')
        return false
      }
    },
  }
}
