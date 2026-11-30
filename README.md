# Compliance Ops

Plataforma de validación de cumplimiento regulatorio para infraestructura en
Google Cloud, con Terraform y un agente de IA.

Todo cambio de infraestructura entra por pull request. El pipeline genera el
`terraform plan` en JSON y un motor de políticas lo evalúa contra un catálogo de
controles mapeado a marcos regulatorios. Si hay una violación crítica o alta, el
pull request se bloquea.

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
| Catálogo de controles | 8, con 69 pruebas unitarias |
| Pipeline de validación y compuerta | En cada PR, contra el plan real de `dev` |
| Despliegue con aprobación humana | `Aplicar cambios` y `Desplegar aplicaciones`, con el environment `dev` |
| Ambiente `dev` | Desplegado en GCP: red, VMs, Cloud SQL, KMS, Cloud Run |
| Detección de drift | `drift.yml`, programado cada hora |
| Frontend | En Cloud Run; 7 de 10 pantallas con la API, el resto con datos de ejemplo |
| API REST | En Cloud Run, login con Identity Platform; guarda en memoria (sin Postgres) |
| Agente de IA | Núcleo listo y probado con modelo falso; no corre en el pipeline (Vertex requiere cuenta de pago) |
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

Empieza por [docs/arquitectura.md](docs/arquitectura.md). El índice completo
está en [docs/README.md](docs/README.md).

## Marcos en alcance

CIS Benchmark for GCP, LFPDPPP y NIST SP 800-53 / SOC 2.
