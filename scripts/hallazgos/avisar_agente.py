"""Avisa en Slack del análisis del agente sobre un cambio bloqueado.

El aviso de la compuerta (`.github/actions/notificar-slack`) dice QUÉ se
bloqueó. Este dice lo que el agente añade: qué atender primero, por qué y qué
acción sugiere para cada violación. Lee `decision.json`, que escribe la CLI
del agente, y lo envía a un Incoming Webhook.

    SLACK_WEBHOOK=... python3 scripts/hallazgos/avisar_agente.py decision.json

- Nunca decide nada ni cambia el resultado del job: sin webhook, sin decisión
  o con Slack caído deja un aviso en la corrida y termina con código 0.
- El webhook llega por la variable de entorno SLACK_WEBHOOK y no se imprime.
- El texto que escribe el modelo se neutraliza antes de enviarlo: en Slack,
  `<!channel>` o `<@usuario>` notificarían a personas reales.

Solo usa la biblioteca estándar, como el resto de scripts/.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request

MAXIMO_CLASIFICACIONES = 8
ACCIONES = {
    "proponer_pr": "proponer PR",
    "escalar_jira": "escalar a Jira",
    "ninguna": "ninguna (hay excepción)",
}


def limpio(texto: object, limite: int = 600) -> str:
    """Texto seguro para mrkdwn de Slack, en una línea y recortado."""
    plano = " ".join(str(texto if texto is not None else "").split())
    # Slack interpreta <...> (menciones, enlaces) y las entidades &, <, >.
    plano = plano.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    return plano if len(plano) <= limite else plano[: limite - 1].rstrip() + "…"


def construir(decision: dict, entorno: dict) -> dict | None:
    """El payload de Block Kit, o None si no hay nada que avisar."""
    estado = decision.get("estado")
    if estado not in ("analizado", "error_agente"):
        # sin_violaciones y sin_analisis: el aviso de la compuerta ya lo dijo todo.
        return None

    pr = entorno.get("URL_PR", "")
    titulo_pr = limpio(entorno.get("TITULO_PR", ""), 150)
    corrida = entorno.get("URL_EJECUCION", "")
    ambiente = limpio(decision.get("ambiente", "Dev"), 20)

    if estado == "error_agente":
        cabecera = "⚠️ Agente no disponible: el cambio sigue bloqueado"
        cuerpo = f"*Motivo:* {limpio(decision.get('error') or 'desconocido', 300)}"
        lineas: list[str] = []
    else:
        clasificaciones = sorted(
            decision.get("clasificaciones") or [],
            key=lambda c: (c.get("prioridad", 9), str(c.get("violacion", ""))),
        )
        urgentes = sum(1 for c in clasificaciones if c.get("prioridad") == 1)
        cabecera = f"🤖 Agente: {len(clasificaciones)} violación(es) explicadas, {urgentes} con prioridad 1"
        cuerpo = limpio(decision.get("resumen", ""), 900)
        lineas = [
            f"• *P{c.get('prioridad', '?')}* · `{limpio(c.get('control', ''), 20)}` · "
            f"`{limpio(c.get('recurso') or 'sin recurso', 120)}` · {limpio(c.get('severidad', ''), 12)} · "
            f"acción: {ACCIONES.get(c.get('accion_sugerida'), 'sin acción')}"
            for c in clasificaciones[:MAXIMO_CLASIFICACIONES]
        ]
        if len(clasificaciones) > MAXIMO_CLASIFICACIONES:
            lineas.append(f"… y {len(clasificaciones) - MAXIMO_CLASIFICACIONES} más en el comentario del PR.")

    bloques: list[dict] = [
        {"type": "header", "text": {"type": "plain_text", "text": cabecera[:150]}},
        {"type": "section", "text": {"type": "mrkdwn", "text": cuerpo or "Sin resumen."}},
    ]
    if lineas:
        bloques.append({"type": "section", "text": {"type": "mrkdwn", "text": "\n".join(lineas)[:2900]}})

    pie = [f"Ambiente {ambiente}", "El agente explica y prioriza; el veredicto lo dio la compuerta."]
    if pr.startswith("https://"):
        pie.insert(0, f"<{pr}|{titulo_pr or 'Pull request'}>")
    if corrida.startswith("https://"):
        pie.append(f"<{corrida}|Ver la corrida>")
    bloques.append({"type": "context", "elements": [{"type": "mrkdwn", "text": " · ".join(pie)[:2900]}]})

    return {"text": cabecera, "blocks": bloques}


def enviar(webhook: str, payload: dict) -> None:
    peticion = urllib.request.Request(
        webhook,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(peticion, timeout=20) as respuesta:
        respuesta.read()


def aviso(mensaje: str) -> int:
    print(f"::warning title=Aviso del agente a Slack no enviado::{mensaje}")
    return 0


def principal(argv: list[str] | None = None, enviar_fn=enviar, entorno: dict | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("decision", help="decision.json que escribe la CLI del agente")
    parser.add_argument("--seco", action="store_true", help="Imprime el mensaje en vez de enviarlo")
    args = parser.parse_args(argv)
    entorno = os.environ if entorno is None else entorno

    try:
        with open(args.decision, encoding="utf-8") as archivo:
            decision = json.load(archivo)
        if not isinstance(decision, dict):
            raise ValueError("no es un objeto")
    except (OSError, ValueError):
        return aviso(f"no se pudo leer {args.decision}")

    payload = construir(decision, entorno)
    if payload is None:
        print(f"Estado «{decision.get('estado')}»: no hay análisis que avisar.")
        return 0
    if args.seco:
        print(json.dumps(payload, ensure_ascii=False, indent=2))
        return 0

    webhook = entorno.get("SLACK_WEBHOOK", "").strip()
    if not webhook:
        return aviso("falta el secret SLACK_WEBHOOK_HALLAZGOS. Ver docs/compuerta.md")
    try:
        enviar_fn(webhook, payload)
    except urllib.error.HTTPError as error:
        # Sin la URL en el mensaje: el webhook es una credencial.
        return aviso(f"Slack respondió {error.code}")
    except (urllib.error.URLError, OSError) as error:
        return aviso(f"no se pudo contactar con Slack ({type(error).__name__})")
    print("Análisis del agente enviado a Slack.")
    return 0


if __name__ == "__main__":
    sys.exit(principal())
