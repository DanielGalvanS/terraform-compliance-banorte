# Agente de cumplimiento

Un solo agente de [Google ADK](https://google.github.io/adk-docs/) que lee el
veredicto de la compuerta de políticas y, por cada violación, la **explica, la
prioriza y sugiere qué hacer**. Usa Gemini.

**El agente no decide si un cambio se bloquea.** Eso lo decide la compuerta
(`infra/pipelines/scripts/policy_check.sh`), y el agente no tiene forma de
cambiarlo:

- Sus cuatro herramientas son de solo lectura.
- El resultado de la compuerta y la severidad los copia el código, no el modelo.
- El modelo puede subir la urgencia de una violación, nunca bajarla de lo que
  marca su severidad, y solo puede sugerir «ninguna» acción si el código confirma
  una excepción activa en la API. Los secretos expuestos (CO-SEC-01) y los
  permisos amplios de IAM (CO-IAM-01) siempre se escalan, aunque el modelo
  sugiera un PR. Cada corrección queda en `ajustes`.
- El texto del modelo se neutraliza antes del comentario del PR: no menciona a
  nadie con `@`, ni inserta HTML, imágenes o enlaces.
- Si el agente falla o responde algo incompleto, la decisión es `error_agente`,
  el comando sale con código 1 y el pipeline bloquea (regla segura, DEV-46).

```
veredicto.json + plan.json ─► violaciones + plan sanitizado ─► agente ADK (Gemini)
                                                                │ consultar_control
                                                                │ consultar_recurso
                                                                │ buscar_hallazgos
                                                                │ buscar_excepciones
                                                                ▼
                         respuesta validada (Pydantic + invariantes) ─► decision.json
                                                                         comentario.md
```

## Archivos

| Archivo | Qué hace |
|---|---|
| `agente/agent.py` | Define el agente: modelo, instrucción, herramientas y esquema de salida. |
| `agente/instruccion.py` | El prompt, con versión (`VERSION_PROMPT`). |
| `agente/herramientas.py` | Las herramientas de solo lectura. |
| `agente/sanitizar.py` | Qué parte del plan puede ver el modelo: una lista de lo permitido, sin secretos ni correos. |
| `agente/violaciones.py` | Veredicto → violaciones con id (`V01`…) y dirección del recurso. |
| `agente/catalogo.py` | Lee `infra/policies/mappings.yaml`, la misma fuente que la compuerta y la API. |
| `agente/ejecutar.py` | Corre el agente, reintenta una vez e impone los invariantes. |
| `agente/remediacion.py` | PR de remediación con plantillas fijas por control (`--proponer-pr`). |
| `agente/acciones.py` | Lo que el agente no puede hacer por sí mismo: el comentario del PR y el registro en la API. |
| `agente/jira.py` | Escala a Jira las violaciones sin remediación segura (RF-07). |
| `agente/cli.py` | `python -m agente analizar …` |

## Correrlo en local

```bash
cd apps/agent
python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt

# Pruebas: no llaman a Gemini.
.venv/bin/python -m pytest
```

Para hablar con el modelo de verdad se usa una llave gratuita de [Google AI Studio](https://aistudio.google.com/apikey).
**Solo con los planes de ejemplo**, nunca con planes reales.

```bash
export GOOGLE_API_KEY=...            # en tu terminal, nunca en el repo
.venv/bin/python -m agente analizar \
  --veredicto tests/datos/veredicto_violaciones.json \
  --plan ../../infra/policies/fixtures/plan_violaciones.json \
  --salida decision.json --comentario comentario.md

# Interfaz de ADK para ver el razonamiento y las herramientas que usa
.venv/bin/adk web .
```

La llave se guarda solo en el Llavero (Keychain) de la máquina de quien la
corre, nunca en el repo ni en secretos del pipeline. Rotarla: ver
[docs/runbook.md](../../docs/runbook.md).

### Corrida real

El 29 nov 2026 el agente corrió en local con Gemini (llave de AI Studio,
`gemini-3.5-flash`) sobre los planes de ejemplo:

- 13 clasificaciones, una por violación;
- 24 llamadas a herramientas, todas de solo lectura;
- 3 violaciones escaladas a Jira: DEV-56, DEV-57 y DEV-58;
- una segunda corrida no duplicó nada: encontró los 3 tickets abiertos por su
  etiqueta `hallazgo-<hash>` y les agregó un comentario.

**Trabajo futuro: Vertex AI con `app-agente`.** No está implementado: Vertex
responde 403 mientras el proyecto siga en la prueba gratuita de GCP, así que
el agente no usa todavía la cuenta `app-agente` ni corre en el pipeline. Lo
que sigue describe cómo se haría (ver [Vertex AI](#vertex-ai)):

```bash
export GOOGLE_GENAI_USE_VERTEXAI=TRUE
export GOOGLE_CLOUD_PROJECT=<proyecto>
export GOOGLE_CLOUD_LOCATION=global   # los Gemini 3.x no existen en us-central1 (404)
```

| Variable | Para qué | Por defecto |
|---|---|---|
| `MODELO_AGENTE` | Modelo de Gemini | `gemini-3.5-flash` |
| `MODELO_RESPALDO` | Modelo del segundo intento si el primero falla; vacío lo desactiva | `gemini-3.5-flash-lite` |
| `API_URL` | API de cumplimiento, para `buscar_hallazgos` y `buscar_excepciones` | sin API: las búsquedas responden "no disponible" |
| `API_TOKEN` | Token del agente para la API (rol `Agente`, solo lectura más registrar su decisión). En desarrollo: `AUTH_SECRETO=… npm run token --workspace @compliance-ops/api -- --rol Agente`. Nunca llega al modelo | sin token: la API responde 401 y las búsquedas dan "no disponible" |
| `AGENTE_DEBUG` | `1` muestra el rastro completo de ADK cuando Gemini falla | apagado: el motivo sale en una línea |
| `RUTA_CATALOGO` | Catálogo de controles | `infra/policies/mappings.yaml` |

## Salida

`decision.json` es el registro que pide DEV-46. Contiene:

- las entradas (su hash);
- el veredicto copiado;
- una clasificación por violación: prioridad, explicación, riesgo, remediación, acción sugerida, confianza y citas del catálogo;
- las herramientas usadas;
- los `ajustes` que el código hizo a la opinión del modelo;
- los `intentos_fallidos`, con el modelo y el motivo («modelo saturado o sin respuesta (503)»);
- el modelo que respondió y la versión del prompt.

| `estado` | Cuándo | Código de salida |
|---|---|---|
| `analizado` | Clasificó todas las violaciones | 0 |
| `sin_violaciones` | La compuerta dio conforme; no se llama al modelo | 0 |
| `sin_analisis` | La compuerta dio error, o bloqueó sin violaciones legibles; ya bloquea ella | 0 |
| `error_agente` | El modelo falló, se tardó o respondió incompleto | 1 (bloquea) |

### Registro en la API

Con `API_URL`, después de escribir `decision.json` la CLI la registra en
`POST /api/v1/decisiones` con el token de `API_TOKEN`. Se manda un
subconjunto (`acciones.para_api`); el archivo completo queda como artefacto
del pipeline y `hashEntradas` liga los dos.

- **Si el registro falla, sale con código 1** y el pipeline bloquea: una
  decisión sin evidencia no debe dejar pasar un despliegue.
- **Un 200 no basta.** Solo cuenta como registrada si la respuesta es JSON
  con el mismo `ejecucionId` y `hashEntradas` que se enviaron. Un proxy o
  balanceador que responda 200 con una página HTML no debe pasar por éxito.
- También se registra un `error_agente`: que el agente falló es evidencia.
- Reenviar la misma ejecución no la duplica (la API es idempotente por
  `ejecucionId`).

Sin `API_URL` no se registra nada y el comportamiento es el de antes.

## PR de remediación

Con `--proponer-pr`, por cada violación que el agente clasificó como
`proponer_pr` se abre un PR con el cambio de Terraform. **El cambio no lo
escribe el modelo**: lo hace una plantilla fija por control
(`agente/remediacion.py`), después de validar la decisión.

| Control | Plantilla |
|---|---|
| CO-NET-01 | En la regla de firewall señalada, `0.0.0.0/0` pasa a `35.235.240.0/20` (IAP) y `::/0` se quita |
| CO-TAG-01 | El recurso recibe `labels = local.etiquetas` (o `var.etiquetas` dentro de un módulo); en Cloud SQL, `settings.user_labels`. Si ya tiene un mapa literal de una línea, se combina con `merge(...)` |
| Los demás | Se omiten: «sin plantilla segura» |

La plantilla busca el bloque `resource` por la dirección del plan (tipo y
nombre; para `module.x.…` sigue el `source` de los módulos desde
`infra/environments`). **Si no lo encuentra o hay más de uno, no adivina**: lo
omite con el motivo. También omite lo que dejaría de ser mecánico: rangos o
puertos en variables, una regla que también abre otros puertos (partirla es
decisión de diseño), reglas `deny`, o etiquetas que ya vienen de una variable
(entonces faltan en quien la pasa, no en el recurso). Aplicar la plantilla dos
veces no cambia nada.

Por cada cambio: rama `remediacion/<control>-<hash>`, commit que cita el
control y los hallazgos, `git push` de esa rama y `gh pr create` con la
violación, la explicación del agente (neutralizada como en el comentario), el
diff y el aviso «Este PR lo propuso el agente; no se fusiona solo y pasa por la
misma compuerta».

- Nunca empuja a `main` ni fusiona: hay una barrera que rechaza `gh pr merge`,
  `git merge`, `--force` y cualquier push a `main` o `master`.
- Si el árbol de trabajo tiene cambios sin commit, no hace nada.
- Los comandos van como lista de argumentos, sin shell.
- El resultado no cambia el código de salida: eso lo decide la compuerta.

```bash
# Ver el diff y el texto del PR sin tocar git
.venv/bin/python -m agente analizar --veredicto … --plan … --proponer-pr --simular
```

Los planes de ejemplo de `infra/policies/fixtures/` usan direcciones que no
existen en `infra/` (`google_compute_firewall.allow_ssh`…), así que con ellos
todo sale omitido con «no se encontró resource … en infra/».
### Escalamiento a Jira

Cuando una clasificación queda con `accion_sugerida: escalar_jira` (no hay una
remediación segura que proponer en un PR; los secretos expuestos y los permisos
amplios siempre caen aquí), `--escalar-jira` abre un ticket en Jira Cloud. Lo
hace el código después de validar la decisión, no el modelo: el agente sigue
sin herramientas que escriban.

1. Crea un token de API en
   [id.atlassian.com › Seguridad › Tokens de API](https://id.atlassian.com/manage-profile/security/api-tokens).
   Mejor con una cuenta de servicio que solo pueda crear y comentar en el proyecto.
2. Exporta las variables **en tu terminal o como secretos del pipeline, nunca en el repo**:

| Variable | Para qué | Por defecto |
|---|---|---|
| `JIRA_URL` | Sitio de Jira Cloud, por ejemplo `https://equipo.atlassian.net` | — |
| `JIRA_EMAIL` | Correo de la cuenta dueña del token | — |
| `JIRA_TOKEN` | Token de API. Solo viaja en la cabecera Basic; nunca se imprime | — |
| `JIRA_PROYECTO` | Clave del proyecto, por ejemplo `CO` | — |
| `JIRA_TIPO` | Tipo de ticket | `Task` |
| `JIRA_PRIORIDAD` | `1` pone la prioridad según la severidad (Crítica→Highest, Alta→High, Media→Medium, Baja→Low). Apagado por defecto porque muchos esquemas de proyecto no tienen el campo en la pantalla y Jira responde 400 | apagado |
| `PR_URL` | Enlace al PR que se agrega a la descripción, si lo hay | — |

```bash
# Ver qué se crearía, sin tocar Jira (el agente sí necesita GOOGLE_API_KEY, como arriba)
.venv/bin/python -m agente analizar \
  --veredicto tests/datos/veredicto_violaciones.json \
  --plan ../../infra/policies/fixtures/plan_violaciones.json \
  --simular-jira

# De verdad
export JIRA_URL=https://<sitio>.atlassian.net JIRA_EMAIL=<correo> JIRA_PROYECTO=<clave>
read -rs JIRA_TOKEN && export JIRA_TOKEN   # no queda en el historial
.venv/bin/python -m agente analizar \
  --veredicto tests/datos/veredicto_violaciones.json \
  --plan ../../infra/policies/fixtures/plan_violaciones.json \
  --escalar-jira
```

Cada ticket lleva el control, sus marcos, la severidad, el recurso, el
ambiente, el origen (Plan o Drift), el commit, la explicación, el riesgo y la
remediación sugerida, con las etiquetas `compliance-ops`, `hallazgo-<hash>` y
el control en minúsculas (`co-sec-01`).

- **No duplica.** `<hash>` son los primeros 12 hex de
  `sha256(control|recurso|ambiente)`. Antes de crear, busca
  `labels = "hallazgo-<hash>" AND statusCategory != Done`; si hay un ticket
  abierto, le agrega un comentario. Si ya se cerró, el siguiente hallazgo abre
  uno nuevo.
- **Nunca bloquea.** Sin las cuatro variables obligatorias se omite y lo dice;
  un error de red o de Jira (400, 401…) queda en el resumen por ticket. Ninguno
  cambia el código de salida: eso lo decide la compuerta.
- Una decisión `error_agente` no escala nada.
- No corre en CI todavía: el pipeline no ejecuta el agente (Vertex pide cuenta
  de pago).

## Si Gemini falla

Con la llave gratuita es común que un modelo esté saturado (503). Cada llamada
a Gemini corta a los 60 s con dos reintentos, y si el primer intento falla el
segundo usa `MODELO_RESPALDO`. Para ver qué modelos acepta tu llave:

```bash
.venv/bin/python -c "from google import genai; print([m.name for m in genai.Client().models.list() if 'flash' in m.name])"
```

| Motivo en `error` | Qué hacer |
|---|---|
| `modelo saturado o sin respuesta (503)` | Esperar unos minutos o cambiar `MODELO_AGENTE` |
| `cuota del modelo agotada (429)` | Esperar un minuto; la capa gratuita tiene límite por minuto |
| `el modelo no existe para esta cuenta (404)` | Elegir otro de la lista de arriba |
| `la llave o la cuenta no puede usar el modelo` | Revisar `GOOGLE_API_KEY` o los permisos de `app-agente` |
| `Vertex AI exige una cuenta de facturación de pago (403)` | El proyecto está en la prueba gratuita de GCP: Vertex no sirve Gemini hasta pasar a una cuenta de pago. Mientras, usar la llave de AI Studio con los planes de ejemplo |

## Datos de prueba

`tests/datos/veredicto_*.json` son la salida real de la compuerta sobre
`infra/policies/fixtures/`, con la fecha y el commit fijos. Si cambia una
política, la prueba `test_los_datos_de_prueba_coinciden_con_la_compuerta_real`
falla en CI. Para regenerarlos:

```bash
bash infra/pipelines/scripts/policy_check.sh infra/policies/fixtures/plan_violaciones.json /tmp/v.json
```

Después se copia el resultado a `tests/datos/veredicto_violaciones.json`,
dejando `fecha`, `commit` y `actor` con los valores fijos y `archivo` como
ruta relativa (`infra/policies/fixtures/plan_violaciones.json`).

## Vertex AI

> **Trabajo futuro.** Nada de esta sección corre hoy: Vertex exige una cuenta
> de facturación de pago. El rol y la cuenta existen en Terraform; el agente
> sigue usando la llave de AI Studio en local.

En GCP el agente llamará a Gemini por Vertex AI con su propia cuenta,
`app-agente`, sin llave. `module "iam"` le da un rol que solo concede
`aiplatform.endpoints.predict` (decisión 19 de `docs/decisiones.md`): puede
pedir respuestas al modelo y nada más.

No hay nada secreto que guardar, así que no hace falta un `.env`. Si lo quieres
para no exportar las tres variables cada vez, `apps/agent/agente/.env` está en
`.gitignore` y `adk web` lo lee solo. Nunca pongas ahí `GOOGLE_API_KEY`.

Requisitos del lado de GCP:

- **Una cuenta de facturación de pago.** En la prueba gratuita Vertex responde
  `403 Access requires an eligible paid billing account` para todos los
  Gemini. El agente lo reporta como `Vertex AI exige una cuenta de facturación
  de pago (403)` y bloquea por regla segura.
- **`GOOGLE_CLOUD_LOCATION=global`.** En `us-central1` los Gemini 3.x dan 404.
- **La API `aiplatform.googleapis.com`.** La habilita el apply de
  `environments/dev`. Los primeros minutos hay 403 y 404 intermitentes
  mientras se propaga.

Para probar en tu máquina **con los permisos reales de `app-agente`**, haz que
tus credenciales locales se hagan pasar por esa cuenta. El dueño del proyecto
te da `roles/iam.serviceAccountTokenCreator` solo sobre ella, y te lo quita al
terminar:

```bash
CUENTA=app-agente@<proyecto>.iam.gserviceaccount.com
gcloud iam service-accounts add-iam-policy-binding "$CUENTA" \
  --member=user:<tu-correo> --role=roles/iam.serviceAccountTokenCreator --project=<proyecto>
gcloud auth application-default login --impersonate-service-account="$CUENTA"
# ... correr el agente ...
gcloud auth application-default login   # vuelve a tus credenciales
gcloud iam service-accounts remove-iam-policy-binding "$CUENTA" \
  --member=user:<tu-correo> --role=roles/iam.serviceAccountTokenCreator --project=<proyecto>
```

Con tus propias credenciales de dueño el agente también funciona, pero eso no
demuestra nada sobre los permisos de `app-agente`.

## Siguiente

- Agregar el paso del agente en `plan.yml`.
- Desplegar en Cloud Run para el drift.
- Correr `--proponer-pr` desde el pipeline, con un token que solo pueda crear ramas `remediacion/*` y PRs (DEV-50).
