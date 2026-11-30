#!/usr/bin/env python3
"""Construye el mensaje de Slack de la compuerta o de la detección de drift.

Dos tipos, según la variable de entorno TIPO:

- `veredicto` (por omisión): lee `veredicto.json`, que escribe
  infra/pipelines/scripts/policy_check.sh, y lo enriquece con la severidad y
  los marcos regulatorios del catálogo (`infra/policies/mappings.yaml`). El
  veredicto solo guarda el control y el mensaje; sin el catálogo el aviso no
  podría decir si un hallazgo es crítico, que es lo primero que alguien
  necesita saber al leerlo.

- `drift`: lee `drift-reporte.json`, que escribe el paso Reporte de
  drift.yml. No usa el catálogo: el drift no habla de controles, habla de
  recursos que dejaron de coincidir con el código.

Escribe el payload de Block Kit en la ruta indicada y deja en la salida
estándar una línea `resultado=<...>` para el paso que invoca.

Uso:

    payload.py <reporte.json> <mappings.yaml> <salida.json>

El YAML se lee con `conftest parse`, que ya es dependencia del pipeline, para
no añadir PyYAML al runner (mismo criterio que scripts/verificar_catalogo.py).
"""

from __future__ import annotations

import hashlib
import json
import os
import pathlib
import shutil
import subprocess
import sys

# Cuántos hallazgos se listan antes de remitir a la ejecución. Un PR que toca
# el etiquetado puede abrir decenas: Slack recorta los mensajes largos y el
# detalle completo ya vive en el comentario del PR y en la evidencia.
MAXIMO_HALLAZGOS = 10

TITULOS = {
    "bloqueado": "⛔ Compuerta: cambio bloqueado",
    "error": "⚠️ Compuerta: el evaluador no pudo opinar",
    "conforme": "✅ Compuerta: cambio conforme",
}

SEVERIDADES = {
    "critica": "Crítica",
    "alta": "Alta",
    "media": "Media",
    "baja": "Baja",
}

# Cuántos recursos se listan en un aviso de drift. Un apply pendiente puede
# mover decenas de recursos a la vez.
MAXIMO_RECURSOS = 12

TITULOS_DRIFT = {
    "drift": "⛔ Drift: la nube no coincide con el código",
    "error": "⚠️ Drift: no se pudo comparar",
    "sin_drift": "✅ Sin drift",
}

# Orden de lectura: lo que bloquea primero. Un hallazgo de severidad
# desconocida se muestra arriba a propósito; es un hueco del catálogo y no
# debería esconderse al final de la lista.
PESO_SEVERIDAD = {"critica": 0, "alta": 1, "media": 2, "baja": 3}


def leer_catalogo(ruta: pathlib.Path) -> dict:
    if not ruta.exists() or shutil.which("conftest") is None:
        return {}
    try:
        salida = subprocess.run(
            ["conftest", "parse", str(ruta)],
            capture_output=True, text=True, check=True, timeout=60,
        ).stdout
        return json.loads(salida)
    except (subprocess.SubprocessError, json.JSONDecodeError):
        # Sin catálogo el aviso sale sin severidad ni marcos. Degradar es
        # correcto: un mensaje pobre es mucho mejor que ningún mensaje cuando
        # la compuerta acaba de bloquear un cambio.
        return {}


def indexar_controles(catalogo: dict) -> dict[str, dict]:
    indice = {}
    nombres = {
        clave: (datos or {}).get("nombre_corto") or clave
        for clave, datos in (catalogo.get("marcos") or {}).items()
    }
    for control in catalogo.get("controles") or []:
        referencias = []
        for marco, entradas in (control.get("mapeo") or {}).items():
            for entrada in entradas or []:
                referencia = str(entrada.get("referencia", "")).strip()
                etiqueta = nombres.get(marco, marco)
                referencias.append(f"{etiqueta} {referencia}".strip())
        indice[control["id"]] = {
            "titulo": control.get("titulo", ""),
            "severidad": control.get("severidad", ""),
            "marcos": referencias,
        }
    return indice


def truncar(texto: str, limite: int) -> str:
    texto = " ".join(texto.split())
    return texto if len(texto) <= limite else texto[: limite - 1] + "…"


def construir(veredicto: dict, indice: dict[str, dict], entorno: dict) -> dict:
    resultado = veredicto.get("resultado", "error")
    violaciones = veredicto.get("violaciones") or []

    def peso(violacion: dict) -> int:
        control = indice.get(violacion.get("control", ""), {})
        return PESO_SEVERIDAD.get(control.get("severidad", ""), -1)

    ordenadas = sorted(violaciones, key=peso)

    bloques: list[dict] = [{
        "type": "header",
        "text": {"type": "plain_text", "text": TITULOS.get(resultado, TITULOS["error"])},
    }]

    campos = [
        ("Ambiente", entorno.get("ambiente") or "—"),
        ("Hallazgos", str(len(violaciones)) if resultado == "bloqueado" else "—"),
        ("Commit", (veredicto.get("commit") or "desconocido")[:8]),
        ("Autor", veredicto.get("actor") or "desconocido"),
    ]
    bloques.append({
        "type": "section",
        "fields": [
            {"type": "mrkdwn", "text": f"*{nombre}*\n{valor}"} for nombre, valor in campos
        ],
    })

    titulo_pr = entorno.get("titulo_pr")
    url_pr = entorno.get("url_pr")
    if titulo_pr and url_pr:
        bloques.append({
            "type": "section",
            "text": {"type": "mrkdwn", "text": f"<{url_pr}|{truncar(titulo_pr, 150)}>"},
        })

    bloques.append({
        "type": "section",
        "text": {"type": "mrkdwn", "text": truncar(veredicto.get("motivo", ""), 500)},
    })

    if resultado == "error":
        # Un error no es un incumplimiento: nadie tiene que corregir Terraform,
        # alguien tiene que revisar el pipeline. Decirlo evita que se trate
        # como un hallazgo más.
        bloques.append({
            "type": "context",
            "elements": [{
                "type": "mrkdwn",
                "text": ":warning: El evaluador falló, así que el cambio se bloquea por "
                        "falla segura. Esto no es una violación de política: revisa la ejecución.",
            }],
        })

    for violacion in ordenadas[:MAXIMO_HALLAZGOS]:
        id_control = violacion.get("control", "desconocido")
        control = indice.get(id_control, {})
        severidad = SEVERIDADES.get(control.get("severidad", ""), "sin clasificar")
        encabezado = f"*`{id_control}`* · {severidad}"
        if control.get("titulo"):
            encabezado += f" · {control['titulo']}"
        lineas = [encabezado, truncar(violacion.get("mensaje", ""), 300)]
        if control.get("marcos"):
            lineas.append("_" + " · ".join(control["marcos"][:4]) + "_")
        bloques.append({
            "type": "section",
            "text": {"type": "mrkdwn", "text": "\n".join(lineas)},
        })

    if len(ordenadas) > MAXIMO_HALLAZGOS:
        restantes = len(ordenadas) - MAXIMO_HALLAZGOS
        bloques.append({
            "type": "context",
            "elements": [{
                "type": "mrkdwn",
                "text": f"Y {restantes} hallazgo(s) más. La lista completa está en el "
                        f"comentario del pull request y en la evidencia de la ejecución.",
            }],
        })

    botones = []
    if url_pr:
        botones.append({
            "type": "button",
            "text": {"type": "plain_text", "text": "Ver el pull request"},
            "url": url_pr,
        })
    if entorno.get("url_ejecucion"):
        botones.append({
            "type": "button",
            "text": {"type": "plain_text", "text": "Ver la ejecución"},
            "url": entorno["url_ejecucion"],
        })
    if botones:
        bloques.append({"type": "actions", "elements": botones})

    if entorno.get("nota"):
        bloques.insert(1, {
            "type": "section",
            "text": {"type": "mrkdwn", "text": entorno["nota"]},
        })

    bloques.append({
        "type": "context",
        "elements": [{
            "type": "mrkdwn",
            "text": f"Catálogo {entorno.get('version_catalogo') or '—'} · "
                    f"{veredicto.get('fecha', '')}",
        }],
    })

    # El texto plano es lo que se ve en la notificación del teléfono y en el
    # listado de canales, donde los bloques no se renderizan.
    resumen = {
        "bloqueado": f"Compuerta: cambio bloqueado en {entorno.get('ambiente') or 'dev'} "
                     f"({len(violaciones)} hallazgo(s))",
        "error": f"Compuerta: el evaluador falló en {entorno.get('ambiente') or 'dev'}",
        "conforme": f"Compuerta: cambio conforme en {entorno.get('ambiente') or 'dev'}",
    }[resultado if resultado in TITULOS else "error"]

    carga = {"text": resumen, "blocks": bloques}
    if entorno.get("canal"):
        carga["channel"] = entorno["canal"]
    return carga


def construir_drift(reporte: dict, entorno: dict) -> dict:
    """Mensaje de la detección horaria de drift.

    SOBRE LA CAUSA DEL DRIFT
    drift.yml compara la nube con el código de `main`, así que un plan que
    quiere cambiar algo tiene dos causas muy distintas y el mensaje no debe
    confundirlas:

    - `resource_drift` (el campo `cambiados_fuera_de_terraform`) es lo que
      Terraform vio cambiar FUERA de él: alguien tocó la consola de GCP.
    - `resource_changes` (el campo `cambios`) es lo que Terraform haría. Si
      hay cambios pero nada cambió fuera, lo más probable es que el código
      vaya por delante de la nube: un PR de infra fusionado y sin aplicar.

    La segunda no es un incidente, es un recordatorio de correr Aplicar
    cambios. Tratarlas igual es la forma más rápida de que el canal se
    ignore.
    """
    resultado = reporte.get("resultado", "error")
    cambios = reporte.get("cambios") or []
    externos = reporte.get("cambiados_fuera_de_terraform") or []

    # Los atributos ignorados a propósito (la imagen de Cloud Run, que mueve
    # el workflow Desplegar aplicaciones) aparecen en resource_drift. Por eso
    # esto orienta, no sentencia.
    if resultado == "drift":
        if externos:
            causa = (":rotating_light: Hay recursos que cambiaron *fuera de Terraform*. "
                     "Si nadie lo hizo a propósito, se revierte con *Aplicar cambios*.")
        else:
            causa = (":information_source: Nada cambió fuera de Terraform, así que "
                     "probablemente el código vaya por delante de la nube: un PR de infra "
                     "fusionado y sin aplicar. Se resuelve corriendo *Aplicar cambios*.")
    else:
        causa = ""

    bloques: list[dict] = [{
        "type": "header",
        "text": {"type": "plain_text", "text": TITULOS_DRIFT.get(resultado, TITULOS_DRIFT["error"])},
    }]

    campos = [
        ("Ambiente", reporte.get("ambiente") or entorno.get("ambiente") or "—"),
        ("Recursos por cambiar", str(len(cambios)) if resultado == "drift" else "—"),
        ("Commit de main", (reporte.get("commit") or "desconocido")[:8]),
        ("Cambiados fuera de Terraform", str(len(externos)) if externos else "ninguno"),
    ]
    bloques.append({
        "type": "section",
        "fields": [{"type": "mrkdwn", "text": f"*{n}*\n{v}"} for n, v in campos],
    })

    if causa:
        bloques.append({"type": "section", "text": {"type": "mrkdwn", "text": causa}})

    if resultado == "error":
        bloques.append({
            "type": "section",
            "text": {"type": "mrkdwn", "text": ":warning: El plan de comparación falló, así que "
                     "*no se sabe* si hay drift. Esto no es un hallazgo: revisa la ejecución."},
        })

    if cambios:
        lineas = []
        for cambio in cambios[:MAXIMO_RECURSOS]:
            acciones = ", ".join(cambio.get("acciones") or []) or "—"
            marca = " :rotating_light:" if cambio.get("recurso") in externos else ""
            lineas.append(f"• `{cambio.get('recurso', '?')}` → {acciones}{marca}")
        if len(cambios) > MAXIMO_RECURSOS:
            lineas.append(f"• y {len(cambios) - MAXIMO_RECURSOS} recurso(s) más")
        bloques.append({
            "type": "section",
            "text": {"type": "mrkdwn", "text": "*Lo que Terraform haría*\n" + "\n".join(lineas)},
        })

    if entorno.get("url_ejecucion"):
        bloques.append({
            "type": "actions",
            "elements": [{
                "type": "button",
                "text": {"type": "plain_text", "text": "Ver la ejecución"},
                "url": entorno["url_ejecucion"],
            }],
        })

    if entorno.get("nota"):
        bloques.insert(1, {
            "type": "section",
            "text": {"type": "mrkdwn", "text": entorno["nota"]},
        })

    bloques.append({
        "type": "context",
        "elements": [{"type": "mrkdwn", "text": f"{reporte.get('fecha', '')}"}],
    })

    ambiente = reporte.get("ambiente") or entorno.get("ambiente") or "dev"
    resumen = {
        "drift": f"Drift en {ambiente}: {len(cambios)} recurso(s) no coinciden con main",
        "error": f"Drift en {ambiente}: no se pudo comparar la nube con el código",
        "sin_drift": f"Sin drift en {ambiente}",
    }[resultado if resultado in TITULOS_DRIFT else "error"]

    carga = {"text": resumen, "blocks": bloques}
    if entorno.get("canal"):
        carga["channel"] = entorno["canal"]
    return carga


def huella(tipo: str, reporte: dict) -> str:
    """Identifica *este* problema, para no repetir el mismo aviso cada hora.

    drift.yml corre cada hora. Un drift que nadie resuelve en un día son 24
    mensajes idénticos, y un canal así deja de leerse: el ruido no es un
    inconveniente, es lo que rompe el control. La huella resume qué está mal,
    sin la fecha ni el número de ejecución, para que dos corridas del mismo
    problema den el mismo valor y la segunda se pueda callar.

    Cambiar el conjunto de recursos (o pasar de drift a error) cambia la
    huella, y entonces sí se avisa: es información nueva.
    """
    resultado = reporte.get("resultado", "error")
    if tipo == "drift":
        partes = sorted(
            f"{c.get('recurso', '?')}:{','.join(sorted(c.get('acciones') or []))}"
            for c in (reporte.get("cambios") or [])
        )
    else:
        partes = sorted(
            f"{v.get('control', '?')}:{v.get('archivo', '')}"
            for v in (reporte.get("violaciones") or [])
        )
    crudo = f"{tipo}|{resultado}|" + "|".join(partes)
    return hashlib.sha256(crudo.encode("utf-8")).hexdigest()[:16]


def main() -> int:
    if len(sys.argv) != 4:
        print(__doc__, file=sys.stderr)
        return 2

    ruta_reporte, ruta_catalogo, ruta_salida = (pathlib.Path(a) for a in sys.argv[1:4])
    tipo = os.environ.get("TIPO", "veredicto")

    if tipo not in ("veredicto", "drift"):
        print(f"Tipo desconocido: {tipo}", file=sys.stderr)
        return 2

    if not ruta_reporte.exists():
        print(f"No existe el reporte: {ruta_reporte}", file=sys.stderr)
        return 3

    try:
        reporte = json.loads(ruta_reporte.read_text(encoding="utf-8"))
    except json.JSONDecodeError as error:
        print(f"El reporte no es JSON legible: {error}", file=sys.stderr)
        return 3

    entorno = {
        "ambiente": os.environ.get("AMBIENTE", ""),
        "canal": os.environ.get("CANAL", ""),
        "nota": os.environ.get("NOTA", ""),
        "url_pr": os.environ.get("URL_PR", ""),
        "titulo_pr": os.environ.get("TITULO_PR", ""),
        "url_ejecucion": os.environ.get("URL_EJECUCION", ""),
    }

    if tipo == "drift":
        carga = construir_drift(reporte, entorno)
    else:
        # El catálogo solo hace falta para los hallazgos.
        catalogo = leer_catalogo(ruta_catalogo)
        entorno["version_catalogo"] = catalogo.get("version_catalogo", "")
        carga = construir(reporte, indexar_controles(catalogo), entorno)

    ruta_salida.write_text(json.dumps(carga, ensure_ascii=False), encoding="utf-8")
    print(f"resultado={reporte.get('resultado', 'error')}")
    print(f"huella={huella(tipo, reporte)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
