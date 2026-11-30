# evidence

Dónde queda hoy la evidencia de cumplimiento y qué falta. Esta carpeta no
contiene código: el registro lo escribe la API y los artefactos los publica
GitHub Actions.

## Lo que existe

| Evidencia | Dónde vive | Cuánto dura | Quién la escribe |
| --- | --- | --- | --- |
| Cadena de eventos de la API (decisiones sobre excepciones, cambios de estado de hallazgos, decisiones del agente) | Bucket de evidencia de `infra/modules/logging`, un objeto por evento (`evidencia/<secuencia>.json`) | Retención de 365 días | La API, con `roles/storage.objectCreator` |
| Veredicto de la compuerta y `plan.json` de cada PR | Artefacto `veredicto-<PR>` de `plan.yml` | 90 días | GitHub Actions |
| Plan aprobado, huella SHA-256 y evidencia del apply | Artefactos `plan-<ambiente>-<run>` y `evidencia-<ambiente>-<run>` de `apply.yml` | 90 días | GitHub Actions |
| Reporte de drift | Artefacto `drift-<ambiente>-<run>` de `drift.yml` (`drift-reporte.json`, `drift.json`) | 90 días | GitHub Actions |
| Reporte de cumplimiento | `GET /api/v1/reportes/cumplimiento` (JSON o CSV), descargable desde la pantalla de evidencia | Se genera al pedirlo; no se guarda | La API |

**La cadena de la API.** Cada evento guarda el hash del anterior y su propio
hash es el sha256 de ese hash más el JSON canónico del evento. Si alguien
altera o borra un evento intermedio, `GET /api/v1/evidencia` responde
`integra: false`. Los detalles están en `apps/api/README.md`, «Evidencia».

**La retención no está bloqueada en `dev`** (`bloquear_retencion = false`,
decisión 6 de `docs/decisiones.md`). Impide borrar un objeto antes de 365
días, pero un administrador del proyecto puede acortar o quitar la política.
El bucket tiene `prevent_destroy` y sobrevive a destruir el ambiente.

**Los artefactos de GitHub no son inmutables**: un administrador del
repositorio puede borrarlos, y vencen a los 90 días.

## Lo que falta

- **Bloquear la retención** en producción, cuando Cumplimiento confirme el
  plazo según el marco más estricto. Es irreversible.
- **Firmar los artefactos** (veredicto, plan, reporte de drift), por ejemplo
  con KMS o cosign. Hoy ninguno va firmado.
- **Copiar los artefactos de GitHub al bucket**, para que no dependan de los
  90 días de Actions.
- **Base de datos con el hash y la ruta de cada artefacto.** La API no se
  conecta todavía a Cloud SQL; el índice de la cadena vive en memoria y se
  reconstruye leyendo el bucket al arrancar.
- **Plantillas de reporte por marco**: el reporte actual es uno solo, filtrado
  por marco, ambiente y periodo.
