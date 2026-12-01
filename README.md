# Compliance Ops

Plataforma de validación de cumplimiento regulatorio para infraestructura en
Google Cloud, con Terraform y un agente de IA.

Todo cambio de infraestructura entra por pull request. El pipeline genera el
`terraform plan` en JSON y un motor de políticas lo evalúa contra un catálogo de
controles mapeado a marcos regulatorios. Si hay una violación crítica o alta, el
check del plan queda en rojo; impide mezclar cuando ese check es obligatorio en
la protección de `main`.

## Regla central

**Las políticas deciden el bloqueo; la IA interpreta y orquesta.** El agente
clasifica hallazgos, los explica y propone remediaciones como pull requests de
Terraform, pero no puede anular un veredicto ni aplicar cambios en producción.
Si el agente o el evaluador fallan, el pipeline bloquea y notifica.

## Estructura

```
apps/web/      Frontend (React + TypeScript + Vite)
apps/api/      API REST (Fastify + Zod + Drizzle)
apps/agent/    Agente de IA (Google ADK + Gemini)
infra/         Terraform, políticas y evidencia
docs/          Arquitectura, decisiones y resultados
```

## Estado

| Pieza | Estado |
| --- | --- |
| Módulos de Terraform | 11, con `terraform test` en 4 |
| Catálogo de controles | 8, con más de 100 pruebas unitarias (`conftest verify`) |
| Pipeline de validación y compuerta | En cada PR, contra el plan real de `dev` |
| Análisis estático | Checkov sobre el HCL de `infra/` en `validate.yml` |
| Despliegue con aprobación humana | `Aplicar cambios` y `Desplegar aplicaciones`, con el environment `dev` |
| Ambiente `dev` | Desplegado en GCP: red, VMs, Cloud SQL, KMS, Cloud Run |
| Detección de drift | `drift.yml`: programado cada hora; GitHub lo ejecuta con retraso, en la práctica cada 5–11 h; se puede lanzar a mano |
| Frontend | En Cloud Run; 10 pantallas (acceso y 9 rutas). Leen de la API: acceso, visión general, pipeline (corridas reales), hallazgos, excepciones, aprobaciones, agente, evidencia e inventario (la foto del estado de Terraform que manda el pipeline; la topología y los módulos salen del código); rendimiento muestra los resultados medidos el 29 nov como datos fijos |
| API REST | En Cloud Run, login con Identity Platform; hallazgos, excepciones y decisiones en Cloud SQL por IP privada, evidencia en bucket |
| Reportes | `GET /api/v1/reportes/cumplimiento` en JSON o CSV, descargable desde la pantalla de evidencia |
| Agente de IA | En `plan.yml`: cuando la compuerta bloquea, explica y prioriza las violaciones en un comentario del PR (secret `GOOGLE_API_KEY`, llave de AI Studio). No cambia el veredicto |
| Escalamiento a Jira y PR de remediación | En la CLI del agente (`--escalar-jira`, `--proponer-pr`); se corren en local, no en CI |
| Pruebas de rendimiento | Primera ejecución el 29 nov, ver [docs/rendimiento.md](docs/rendimiento.md) |

Lo que queda fuera del MVP está en la tabla de [docs/arquitectura.md](docs/arquitectura.md).

## Desarrollo

```bash
npm install          # instala los workspaces
npm run dev          # frontend en http://localhost:5173
npm run dev:api      # API en http://127.0.0.1:8080
npm test             # pruebas de todos los workspaces
npm run build        # typecheck y bundle
```

Comprobar las políticas sin necesidad de GCP:

```bash
conftest verify --policy infra/policies/rego
infra/pipelines/scripts/policy_check.sh infra/policies/fixtures/plan_conforme.json
```

Terraform y las políticas se trabajan desde `infra/`; consulta su README para
las convenciones obligatorias.

## Documentación

Empieza por [docs/arquitectura.md](docs/arquitectura.md). Qué hacer cuando
algo falla está en [docs/runbook.md](docs/runbook.md). El índice completo está
en [docs/README.md](docs/README.md).

## Marcos en alcance

CIS Benchmark for GCP, LFPDPPP y NIST SP 800-53 / SOC 2.
