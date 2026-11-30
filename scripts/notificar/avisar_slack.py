#!/usr/bin/env python3
"""Avisa en Slack cuando la compuerta bloquea un PR o el drift encuentra algo.

    SLACK_WEBHOOK_URL=… python3 scripts/notificar/avisar_slack.py veredicto veredicto.json
    SLACK_WEBHOOK_URL=… python3 scripts/notificar/avisar_slack.py drift drift-reporte.json

Contexto que lee del entorno (lo pone GitHub Actions): PR_NUMERO, PR_TITULO,
PR_URL, CORRIDA_URL, AMBIENTE.

Reglas:
- Avisar nunca cambia el resultado. Sin webhook se omite, y si Slack falla
  se deja una advertencia y se sale con 0: la compuerta ya decidió.
- El título del PR lo escribe cualquiera: se escapa para que no pueda
  mencionar a @channel ni meter enlaces (<, > y & en el formato de Slack).
- Solo biblioteca estándar: corre en el runner sin instalar nada.
"""

from __future__ import annotations

import json
import os
import sys
import urllib.request

SIMBOLO = {"bloqueado": ":no_entry:", "error": ":warning:", "drift": ":rotating_light:"}
MAX_LINEAS = 10


def escapar(texto: str) -> str:
    """Escapa lo que Slack interpreta en mrkdwn: <!channel>, <url|texto>, &."""
    return texto.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def _enlace(url: str, texto: str) -> str:
    # La URL la arma GitHub, no el autor del PR; el texto sí se escapa.
    return f"<{url}|{escapar(texto)}>" if url else escapar(texto)


def mensaje_veredicto(veredicto: dict, ctx: dict) -> dict | None:
    """Mensaje para un PR que no pasó la compuerta; None si fue conforme."""
    resultado = veredicto.get("resultado")
    if resultado == "conforme":
        return None
    violaciones = veredicto.get("violaciones") or []
    titulo = f"PR #{ctx.get('PR_NUMERO', '?')} · {ctx.get('PR_TITULO', '')}".strip(" ·")
    encabezado = f"{SIMBOLO.get(resultado, ':warning:')} *Compuerta: {escapar(str(resultado))}* en {_enlace(ctx.get('PR_URL', ''), titulo)}"
    lineas = [encabezado]
    if resultado == "error":
        lineas.append(escapar(veredicto.get("motivo") or "No se pudo evaluar el plan; se bloquea por regla segura."))
    else:
        lineas.append(f"{len(violaciones)} violación(es) de política:")
        for v in violaciones[:MAX_LINEAS]:
            lineas.append(f"• `{escapar(str(v.get('control', '?')))}` {escapar(str(v.get('mensaje', '')))[:200]}")
        if len(violaciones) > MAX_LINEAS:
            lineas.append(f"… y {len(violaciones) - MAX_LINEAS} más")
    if ctx.get("CORRIDA_URL"):
        lineas.append(_enlace(ctx["CORRIDA_URL"], "Ver la corrida"))
    return {"text": "\n".join(lineas)}


def mensaje_drift(reporte: dict, ctx: dict) -> dict | None:
    """Mensaje cuando la nube no coincide con main o el plan falló; None si no hay drift."""
    resultado = reporte.get("resultado")
    if resultado == "sin_drift":
        return None
    ambiente = escapar(str(reporte.get("ambiente") or ctx.get("AMBIENTE", "?")))
    if resultado == "drift":
        cambios = reporte.get("cambios") or []
        lineas = [f"{SIMBOLO['drift']} *Drift en {ambiente}*: la nube no coincide con el código de main ({len(cambios)} recurso(s))."]
        for c in cambios[:MAX_LINEAS]:
            acciones = ", ".join(c.get("acciones", []))
            lineas.append(f"• `{escapar(str(c.get('recurso', '?')))}` → {escapar(acciones)}")
        if len(cambios) > MAX_LINEAS:
            lineas.append(f"… y {len(cambios) - MAX_LINEAS} más")
        lineas.append("Si alguien lo cambió a mano se revierte con *Aplicar cambios*; si es correcto, entra por PR.")
    else:
        lineas = [f"{SIMBOLO['error']} *Drift sin revisar en {ambiente}*: el plan falló y no se sabe si hay drift."]
    if ctx.get("CORRIDA_URL"):
        lineas.append(_enlace(ctx["CORRIDA_URL"], "Ver la corrida"))
    return {"text": "\n".join(lineas)}


def enviar(webhook: str, mensaje: dict, abrir=urllib.request.urlopen) -> bool:
    peticion = urllib.request.Request(
        webhook,
        data=json.dumps(mensaje).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with abrir(peticion, timeout=10) as respuesta:
            return 200 <= respuesta.status < 300
    except Exception:  # noqa: BLE001 — avisar nunca debe tumbar el pipeline
        return False


def main(argv: list[str], entorno=os.environ, abrir=urllib.request.urlopen) -> int:
    if len(argv) != 3 or argv[1] not in ("veredicto", "drift"):
        print("uso: avisar_slack.py veredicto|drift ARCHIVO.json", file=sys.stderr)
        return 2
    webhook = entorno.get("SLACK_WEBHOOK_URL", "").strip()
    if not webhook:
        print("Sin SLACK_WEBHOOK_URL: no se avisa.")
        return 0
    try:
        with open(argv[2], encoding="utf-8") as f:
            datos = json.load(f)
    except (OSError, ValueError):
        print(f"::warning title=Slack::No se pudo leer {argv[2]}; no se avisa.")
        return 0
    ctx = {k: entorno.get(k, "") for k in ("PR_NUMERO", "PR_TITULO", "PR_URL", "CORRIDA_URL", "AMBIENTE")}
    mensaje = (mensaje_veredicto if argv[1] == "veredicto" else mensaje_drift)(datos, ctx)
    if mensaje is None:
        print("Nada que avisar.")
        return 0
    if enviar(webhook, mensaje, abrir):
        print("Aviso enviado a Slack.")
    else:
        # Nunca se imprime el webhook: es un secreto.
        print("::warning title=Slack::No se pudo enviar el aviso.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
