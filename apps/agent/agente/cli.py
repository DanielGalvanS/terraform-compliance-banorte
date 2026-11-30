"""Línea de comandos del agente.

    python -m agente analizar --veredicto veredicto.json --plan plan.json \\
        --ambiente Dev --origen Plan --salida decision.json --comentario comentario.md \\
        [--proponer-pr [--simular]]

Códigos de salida:
    0  el agente terminó (aunque la compuerta haya bloqueado: eso lo decide ella)
    1  el agente falló, o hay API y no se pudo registrar la decisión; el
       pipeline debe bloquear y notificar (regla segura)
    2  la entrada no se pudo leer; también bloquea
"""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
import sys
from pathlib import Path

from . import acciones, remediacion
from .ejecutar import TIEMPO_LIMITE, analizar


def _leer_json(ruta: str) -> dict:
    return json.loads(Path(ruta).read_text(encoding="utf-8"))


def _argumentos(argv: list[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="agente", description="Agente de cumplimiento (Google ADK).")
    sub = parser.add_subparsers(dest="comando", required=True)
    a = sub.add_parser("analizar", help="Clasifica y explica las violaciones de un veredicto.")
    a.add_argument("--veredicto", required=True, help="veredicto.json de policy_check.sh")
    a.add_argument("--plan", help="plan.json (terraform show -json); opcional")
    a.add_argument("--ambiente", default="Dev", choices=["Dev", "QA", "Prod"])
    a.add_argument("--origen", default="Plan", choices=["Plan", "Drift", "Evento", "Auditoría"])
    a.add_argument("--salida", default="decision.json")
    a.add_argument("--comentario", help="Archivo Markdown para el comentario del PR")
    a.add_argument("--api-url", default=os.environ.get("API_URL"))
    a.add_argument("--tiempo-limite", type=float, default=TIEMPO_LIMITE)
    a.add_argument("--proponer-pr", action="store_true", help="Abre un PR de remediación por cada proponer_pr con plantilla")
    a.add_argument("--simular", action="store_true", help="Con --proponer-pr: muestra el diff y el PR sin tocar git")
    a.add_argument("--escalar-jira", action="store_true", help="Abre o comenta tickets de Jira (ver README)")
    a.add_argument("--simular-jira", action="store_true", help="Muestra qué tickets se crearían, sin red")
    return parser.parse_args(argv)


def _silenciar_adk() -> None:
    """ADK imprime el rastro completo de Python cuando Gemini falla, aunque el
    agente lo maneje (reintento, respaldo). El motivo ya queda en una línea en
    decision.json; AGENTE_DEBUG=1 vuelve a mostrar el detalle."""
    if os.environ.get("AGENTE_DEBUG") != "1":
        logging.getLogger("google_adk").setLevel(logging.CRITICAL)


def main(argv: list[str] | None = None) -> int:
    args = _argumentos(argv)
    _silenciar_adk()

    try:
        veredicto = _leer_json(args.veredicto)
        plan = _leer_json(args.plan) if args.plan else None
    except (OSError, ValueError) as error:
        print(f"agente: no se pudo leer la entrada ({error}); se bloquea por regla segura", file=sys.stderr)
        return 2

    try:
        decision = analizar(
            veredicto,
            plan,
            ambiente=args.ambiente,
            origen=args.origen,
            api_url=args.api_url,
            tiempo_limite=args.tiempo_limite,
        )
    except Exception as error:  # noqa: BLE001 — red de seguridad: un error inesperado también bloquea
        print(f"agente no disponible: se bloquea por regla segura ({type(error).__name__}: {error})", file=sys.stderr)
        return 1

    Path(args.salida).write_text(decision.model_dump_json(indent=2), encoding="utf-8")
    if args.comentario:
        Path(args.comentario).write_text(acciones.comentario(decision), encoding="utf-8")

    print(
        f"agente: {decision.estado} · compuerta {decision.resultado_compuerta} · "
        f"{len(decision.clasificaciones)} clasificación(es) -> {args.salida}",
        file=sys.stderr,
    )

    # Jira nunca cambia el código de salida: escalar es un aviso, no la compuerta.
    if args.escalar_jira or args.simular_jira:
        resumen = asyncio.run(
            acciones.escalar_jira(decision, simular=args.simular_jira, pr=os.environ.get("PR_URL"))
        )
        for linea in resumen.lineas():
            print(linea, file=sys.stderr)

    # Se registra también un error_agente: que el agente falló es evidencia.
    # Si hay API y el registro no entra, se bloquea: una decisión sin
    # evidencia no debe dejar pasar un despliegue.
    if args.api_url:
        motivo = asyncio.run(acciones.registrar_en_api(decision, args.api_url))
        if motivo is not None:
            print(f"agente: no se registró la decisión ({motivo}); se bloquea por regla segura", file=sys.stderr)
            return 1

    # El PR es una sugerencia: no cambia el código de salida, que ya decidió la compuerta.
    if args.proponer_pr:
        remediacion.imprimir(remediacion.proponer(decision, simular=args.simular), args.simular)

    if decision.fallo:
        print(f"agente no disponible: se bloquea por regla segura ({decision.error})", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
