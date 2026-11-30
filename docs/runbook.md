# Runbook

Qué hacer cuando algo falla. Cada sección empieza por la señal que se ve y
termina en una acción. El porqué de cada regla está en
[compuerta.md](compuerta.md) y [decisiones.md](decisiones.md).

## 1. Drift detectado

**Señal.** La corrida de **Actions → Drift** sale en rojo (⛔) y el resumen
lista recursos con `update`, `create` o `delete`.

`drift.yml` está programado cada hora, pero GitHub lo ejecuta con retraso: en
la práctica corre cada 5–11 h. Para comprobar algo ya, **Run workflow**.

1. Abre el resumen de la corrida. Por cada recurso dice qué atributo cambió.
   El detalle completo está en el artefacto `drift-dev-<run>`
   (`drift-reporte.json`).
2. Decide si el cambio es legítimo:
   - **No lo es** (alguien tocó la consola): corre **Aplicar cambios** sobre
     `dev`. El apply vuelve la nube a lo que dice `main`, pasando por la
     compuerta y la aprobación humana.
   - **Sí lo es** (el cambio debe quedarse): llévalo al código en un PR. Al
     fusionarlo y aplicarlo, la siguiente corrida sale en verde.
   - **Es un PR fusionado sin aplicar**: corre **Aplicar cambios**.
3. Vuelve a lanzar **Drift** y confirma ✅.

Si la corrida sale ⚠️ (error), el plan no corrió —por ejemplo, el estado
estaba bloqueado por un apply—. Vuelve a lanzarla; no dice nada sobre drift.

## 2. La compuerta da `error`

**Señal.** `veredicto.json` con `resultado: "error"`, el comentario del PR lo
dice y el check `Plan y veredicto del ambiente dev` sale en rojo.

Es falla segura: un evaluador que no puede opinar bloquea igual que una
violación. No se reintenta a ciegas ni se salta el check.

1. Lee `motivo` en el veredicto (artefacto `veredicto-<PR>`) o en el log del
   paso de la compuerta. Los motivos que escribe
   `infra/pipelines/scripts/policy_check.sh`:

   | Motivo | Causa probable | Qué hacer |
   | --- | --- | --- |
   | `conftest no está instalado` / `python3 no está instalado` | Cambió la imagen del runner o el paso de instalación | Revisar el paso de instalación del workflow |
   | `No se encontró el plan` | `terraform plan` o `terraform show -json` falló antes | Ver el log de esos pasos; casi siempre credenciales de WIF o el estado bloqueado |
   | `conftest falló con código N` | Un `.rego` no compila o el plan JSON no es válido | Correr en local `conftest verify --policy infra/policies/rego` |
   | `No se pudo interpretar la salida de conftest` | Cambió el formato de salida de conftest | Revisar la versión fijada de conftest |
   | `El evaluador terminó de forma inesperada` | El script murió a mitad | Leer el log completo del paso |

2. Reproduce en local con el plan del artefacto:

   ```bash
   infra/pipelines/scripts/policy_check.sh plan.json /tmp/veredicto.json
   ```

3. Corrige la causa en un PR y vuelve a correr el workflow.

## 3. El agente falla (`error_agente`)

**Señal.** `decision.json` con `estado: "error_agente"` y la CLI sale con
código 1.

El agente **no corre en CI todavía**: esto solo pasa al correrlo en local.
Cuando entre al pipeline, el mismo resultado bloqueará por regla segura.

Revisa en este orden (el motivo está en `error` y en `intentos_fallidos`):

1. **La llave.** `GOOGLE_API_KEY` exportada en esa terminal y vigente. Si
   AI Studio la revocó, rótala (sección 6).
2. **La cuota.** `429`: la capa gratuita tiene límite por minuto. Espera y
   vuelve a correr.
3. **El modelo.** `503` (saturado) o `404` (no existe para la llave): cambia
   `MODELO_AGENTE` o `MODELO_RESPALDO`. La lista de modelos válidos está en
   `apps/agent/README.md`, «Si Gemini falla».
4. **Vertex.** `403 ... paid billing account`: el proyecto sigue en la prueba
   gratuita. Usa la llave de AI Studio con los planes de ejemplo.

`AGENTE_DEBUG=1` muestra el rastro completo de ADK.

## 4. Break-glass

**Cuándo.** Una emergencia exige mezclar o aplicar algo que la compuerta
bloquea, y no hay tiempo para una excepción aprobada.

**Quién.** Solo el dueño o un administrador del repositorio puede saltarse la
protección de `main` o aprobar el environment `dev`. Nadie más, ni el agente.

1. **Antes**, abre un ticket en Jira con: qué se salta, por qué, quién lo
   decide y el enlace al PR o a la corrida.
2. Haz el cambio mínimo. Si se aplica, que sea por **Aplicar cambios**, no por
   la consola: así queda el plan, su huella y la evidencia del apply.
3. **Registra la evidencia** en el ticket: enlace a la corrida, artefactos
   (`veredicto-<PR>`, `veredicto-dev-<run>`, `evidencia-dev-<run>`) y la hora. El
   plan binario no se conserva: `apply.yml` lo borra al terminar.
4. **Después**, revierte o regulariza en un PR normal que pase la compuerta,
   o solicita una excepción con fecha de vencimiento. Vuelve a activar
   cualquier regla de protección que se haya relajado.
5. Corre **Drift** a mano y confirma ✅. Cierra el ticket con el enlace.

## 5. Destruir y recrear el ambiente

Está en [despliegue.md](despliegue.md), «Destruir el ambiente». Resumen: el
llavero de KMS y el bucket de evidencia se sacan del estado antes del
`destroy` y se importan antes del siguiente `apply`.

## 6. Rotar credenciales

Ninguna de estas va en el repositorio.

**Token de Jira** (escalamiento del agente).

1. En [id.atlassian.com › Seguridad › Tokens de API](https://id.atlassian.com/manage-profile/security/api-tokens),
   crea uno nuevo y revoca el anterior.
2. En tu terminal: `read -rs JIRA_TOKEN && export JIRA_TOKEN`.
3. Comprueba con `--simular-jira` y después una corrida real.

**Llave de AI Studio** (`GOOGLE_API_KEY`). Vive solo en el Llavero (Keychain)
de la máquina de quien corre el agente.

1. En [AI Studio › API keys](https://aistudio.google.com/apikey), crea una
   llave nueva y borra la anterior.
2. Reemplázala en el Llavero:

   ```bash
   security add-generic-password -U -a "$USER" -s GOOGLE_API_KEY -w
   export GOOGLE_API_KEY="$(security find-generic-password -a "$USER" -s GOOGLE_API_KEY -w)"
   ```

   `-w` sin valor la pide por teclado, para que no quede en el historial.
3. Corre el agente sobre los planes de ejemplo para confirmarla.

**Contraseñas de usuarios de Identity Platform.**
`scripts/identidad/crear_usuarios.sh` no cambia la contraseña de un usuario
que ya existe. Para rotarla:

1. Consola de GCP → **Identity Platform → Usuarios** → el usuario →
   **Restablecer contraseña**, o bórralo y vuelve a correr
   `crear_usuarios.sh`, que lo crea con la contraseña que pidas por la
   terminal y le reasigna el rol.
2. Entrega la contraseña nueva por un canal distinto al del aviso.
3. Inicia sesión en el frontend con ese usuario y confirma que la API le
   reconoce el rol (`GET /api/v1/yo`).
