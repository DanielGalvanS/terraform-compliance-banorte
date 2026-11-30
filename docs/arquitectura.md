# Arquitectura

Qué hace el sistema, de qué partes se compone y qué garantías sostiene.

## El problema

Hoy el cumplimiento se revisa a mano, tarde en el ciclo y con la evidencia
repartida. Esta plataforma mueve el control a la izquierda —las políticas se
evalúan sobre el plan de Terraform, antes de aplicar— y lo extiende a la
derecha, vigilando el estado real de la nube después.

## Las tres capas

**Entrega.** El repositorio de Git con los módulos y las políticas, el pipeline
de GitHub Actions y el proyecto de GCP donde viven los recursos.

**Control.** El motor de políticas (OPA/Rego con Conftest), el agente de IA y
los sensores que observan la nube.

**Salida.** El registro de evidencia, la aprobación humana y los tickets.

El agente es el único componente que ve las tres capas y coordina el flujo
entre ellas.

## La garantía que lo sostiene todo

> **Las políticas deciden el bloqueo. La IA interpreta y orquesta.**

El veredicto lo emite Conftest de forma determinista: la misma entrada produce
siempre la misma salida, y esa salida se audita sin preguntarle a un modelo por
qué opinó lo que opinó. El agente clasifica hallazgos, los explica y propone
remediaciones como pull requests, pero no puede anular un veredicto ni aplicar
nada en producción.

De ahí se derivan tres reglas:

1. **Falla segura.** Si el evaluador no puede emitir un juicio, se bloquea.
2. **Producción siempre pasa por una persona.** Los revisores viven en el
   environment de GitHub, donde un commit no los puede quitar.
3. **Toda remediación es un cambio de Terraform.** Nunca un cambio en consola.

## El flujo de un cambio

```
pull request
    │
    ├─ validate.yml ──── terraform fmt y validate
    ├─ policies.yml ──── el catálogo se prueba a sí mismo
    │                    y se ejerce contra los planes de ejemplo
    └─ plan.yml ───────── terraform plan real
                              │
                              ├─ conftest sobre el plan
                              ├─ veredicto.json
                              └─ comentario en el pull request
                                      │
                                   ¿conforme?
                                   no → el PR queda bloqueado
                                   sí → se puede mezclar
                                           │
                                      apply.yml (a mano)
                                           │
                        plan ─ compuerta ─ APROBACIÓN HUMANA ─ apply
                                                                 │
                                                        verificación posterior
```

El apply no vuelve a planear: aplica el archivo de plan que pasó la compuerta,
y comprueba su huella SHA-256 antes de hacerlo.

## Lo que hay construido

| Componente | Estado |
| --- | --- |
| Módulos de Terraform (11) | Listos y aplicados en `dev` |
| Catálogo de políticas (8 controles) | Listo, 69 pruebas |
| Pipeline de validación y compuerta | Listo |
| Despliegue con aprobación humana | Listo |
| Ambiente `dev` integrado | Desplegado en GCP |
| Frontend | En Cloud Run; 7 de 10 pantallas con la API (acceso, dashboard, hallazgos, excepciones, aprobaciones, inventario, evidencia); agente, pipeline y rendimiento con datos de ejemplo |
| API REST | En Cloud Run con Identity Platform; hallazgos, excepciones, decisiones, evidencia en bucket. Datos en memoria: se pierden al reiniciar |
| Persistencia en PostgreSQL | Pendiente (esquema en `apps/api/src/db`, sin conectar) |
| Agente de IA | Núcleo en `apps/agent`, probado con modelo falso; no corre en el pipeline porque Vertex pide cuenta de pago |
| PR de remediación del agente | En `apps/agent` (`--proponer-pr`): plantillas deterministas para CO-NET-01 y CO-TAG-01, probado con git simulado; no corre en el pipeline |
| Reportes exportables | Pendiente: el botón de la pantalla de evidencia no exporta |
| Detección de drift programada | Cada hora con `drift.yml` (ver [compuerta.md](compuerta.md)) |
| Notificación y aprobación por Slack | Pendiente |
| Escalamiento a tickets de Jira | En la CLI del agente (`--escalar-jira`, `apps/agent/agente/jira.py`), sin duplicar tickets abiertos; no corre en CI porque el pipeline no ejecuta el agente (Vertex pide cuenta de pago) |

Con API, la pantalla de aprobaciones muestra las excepciones pendientes y las
decide de verdad. Sin API (prototipo) muestra «Enviada por Slack» porque dibuja
el flujo que se pretende. **No existe ninguna integración con Slack**: ni webhook ni cliente. Jira solo se usa desde la CLI del agente (`--escalar-jira`), fuera del pipeline. La
aprobación que de verdad bloquea un despliegue vive en el environment de
GitHub.

El reto admite Slack o Teams; el equipo eligió **solo Slack**, para no sostener
dos canales de aviso que haya que mantener sincronizados.

## El mini data center

Lo que `environments/dev` despliega en GCP:

```
Internet
   │
   └── Cloud NAT ──── (solo salida)
            │
   ┌────────┴──────────────── VPC mdc-dev ───────────────────┐
   │                                                          │
   │   subred privada 10.10.1.0/24                            │
   │      ├── vm-mdc-dev-01   sin IP pública, acceso por IAP  │
   │      └── vm-mdc-dev-02   sin IP pública, acceso por IAP  │
   │                                                          │
   │   peering de servicios privados                          │
   │      └── Cloud SQL PostgreSQL   IP privada, CMEK         │
   │                                                          │
   └──────────────────────────────────────────────────────────┘

   KMS: 3 llaves (sql, discos, secretos), rotación de 90 días
   Secret Manager: contenedores replicados solo en la región
   Bucket de evidencia: retención, versionado, sin acceso público
```

Son dos instancias porque las pruebas de red con iperf3 necesitan dos extremos.

## Decisiones

Las que no son obvias están explicadas en [decisiones.md](decisiones.md).
