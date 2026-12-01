"""Registra en la API una corrida del pipeline (historial, DEV-43).

La API guarda cada corrida en `/api/v1/ejecuciones` para que un auditor la
consulte. Este script arma el registro a partir de las variables que GitHub
Actions pone en el runner y lo envía.

Un plan (plan.yml), con el veredicto de la compuerta:

    API_TOKEN=... python3 scripts/hallazgos/registrar_corrida.py veredicto.json \\
        --api https://api-mdc-dev-....run.app --pr 47

Un apply (apply.yml) o un despliegue (desplegar.yml), con su resultado y las
aprobaciones del environment tal como las devuelve la API de GitHub
(`gh api repos/<repo>/actions/runs/<id>/approvals`):

    API_TOKEN=... python3 scripts/hallazgos/registrar_corrida.py \\
        --tipo apply --resultado aplicado --huella <sha256 del plan> \\
        --aprobaciones aprobaciones.json --api https://api-mdc-dev-....run.app

- Quién aprobó sale de GitHub, no de un parámetro que alguien escriba: si no
  hay aprobación registrada, el campo va vacío.
- Un apply «aplicado» sin la huella del plan no se registra: la API lo
  rechazaría, y decir «aplicado» sin poder decir qué plan no sirve de nada.

- Es idempotente: la clave sale del número de corrida y del intento, así que
  repetir el paso no duplica el registro.
- API_TOKEN es un ID token de Google de la cuenta ci-plan (rol Pipeline), que
  plan.yml obtiene con Workload Identity Federation. No se imprime nunca.
- No decide nada: el veredicto ya lo dio la compuerta. Si el registro falla,
  el código de salida es 1 y el workflow lo deja como aviso, no como bloqueo.
"""

from __future__ import annotations

import argparse
import datetime
import json
import os
import re
import sys
import urllib.error

# El script vecino se importa por su carpeta y no por el directorio actual: así
# funciona igual lanzado desde la raíz del repositorio o con `python3 -I`.
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cargar_veredicto import leer_violaciones, pedir  # noqa: E402

RESULTADOS_DE_PLAN = {"conforme", "bloqueado", "error"}
# Los mismos que acepta la API (apps/api/src/model/reglasEjecuciones.ts).
RESULTADOS = {
    "apply": {"aplicado", "bloqueado", "fallido", "rechazado", "cancelado"},
    "despliegue": {"desplegado", "fallido", "rechazado", "cancelado"},
}
HUELLA = re.compile(r"^[0-9a-f]{64}$")
MAX_RECURSOS = 200


def leer_aprobaciones(ruta: str | None) -> list[dict]:
    """La respuesta de GitHub sobre quién revisó el environment; [] si no hay."""
    if not ruta:
        return []
    try:
        with open(ruta, encoding="utf-8") as archivo:
            datos = json.load(archivo)
    except (OSError, ValueError):
        return []
    return [a for a in datos if isinstance(a, dict)] if isinstance(datos, list) else []


def a_ejecucion_con_aprobacion(
    tipo: str,
    resultado: str,
    entorno: dict,
    ambiente: str,
    ahora: str,
    huella: str | None = None,
    aprobaciones: list[dict] | None = None,
) -> dict:
    """El cuerpo de POST /ejecuciones para un apply o un despliegue."""
    if resultado not in RESULTADOS[tipo]:
        raise ValueError(f"un {tipo} no puede terminar en «{resultado}»")
    aprobaciones = aprobaciones or []
    rechazo = next((a for a in aprobaciones if a.get("state") == "rejected"), None)
    visto_bueno = next((a for a in reversed(aprobaciones) if a.get("state") == "approved"), None)
    # Si alguien rechazó en el environment, eso es lo que pasó, diga lo que
    # diga el resultado del job (GitHub lo reporta como fallo).
    if rechazo is not None and resultado not in ("aplicado", "desplegado"):
        resultado = "rechazado"
    quien = rechazo if resultado == "rechazado" else visto_bueno
    usuario = (quien or {}).get("user") or {}
    comentario = (quien or {}).get("comment")
    huella = huella if huella and HUELLA.match(huella) else None
    if resultado == "aplicado" and huella is None:
        raise ValueError("un apply aplicado lleva la huella SHA-256 del plan aprobado")

    corrida = entorno.get("GITHUB_RUN_ID", "local")
    intento = entorno.get("GITHUB_RUN_ATTEMPT", "1")
    servidor = entorno.get("GITHUB_SERVER_URL", "https://github.com")
    repositorio = entorno.get("GITHUB_REPOSITORY", "desconocido/desconocido")
    return {
        "clave": f"github:{corrida}:{intento}:{tipo}",
        "tipo": tipo,
        "ambiente": ambiente,
        "resultado": resultado,
        "commit": str(entorno.get("GITHUB_SHA") or "desconocido")[:100],
        "pullRequest": None,
        "lanzadaPor": (entorno.get("GITHUB_ACTOR") or "desconocido")[:100],
        "aprobadaPor": str(usuario["login"])[:100] if isinstance(usuario.get("login"), str) else None,
        "comentarioAprobacion": comentario[:2000] if isinstance(comentario, str) and comentario.strip() else None,
        "huellaPlan": huella if tipo == "apply" else None,
        "violaciones": 0,
        "recursos": [],
        "url": f"{servidor}/{repositorio}/actions/runs/{corrida}",
        "fecha": ahora,
    }


def a_ejecucion(veredicto: dict, entorno: dict, ambiente: str, pr: int | None, ahora: str) -> dict:
    """El cuerpo de POST /ejecuciones para un plan."""
    resultado = veredicto.get("resultado")
    # Un veredicto ilegible o con un resultado desconocido es un error del
    # evaluador: se registra como tal, nunca como conforme.
    if resultado not in RESULTADOS_DE_PLAN:
        resultado = "error"
    violaciones = veredicto.get("violaciones") or []
    recursos = sorted({v.recurso[:300] for v in leer_violaciones(veredicto)})[:MAX_RECURSOS]
    corrida = entorno.get("GITHUB_RUN_ID", "local")
    intento = entorno.get("GITHUB_RUN_ATTEMPT", "1")
    servidor = entorno.get("GITHUB_SERVER_URL", "https://github.com")
    repositorio = entorno.get("GITHUB_REPOSITORY", "desconocido/desconocido")
    return {
        "clave": f"github:{corrida}:{intento}:plan",
        "tipo": "plan",
        "ambiente": ambiente,
        "resultado": resultado,
        "commit": str(veredicto.get("commit") or entorno.get("GITHUB_SHA") or "desconocido")[:100],
        "pullRequest": pr,
        "lanzadaPor": (entorno.get("GITHUB_ACTOR") or "desconocido")[:100],
        "violaciones": len(violaciones),
        "recursos": recursos,
        "url": f"{servidor}/{repositorio}/actions/runs/{corrida}",
        "fecha": ahora,
    }


def principal(argv: list[str] | None = None, pedir_fn=pedir, entorno: dict | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("veredicto", nargs="?", help="veredicto.json de policy_check.sh (solo para un plan)")
    parser.add_argument("--api", required=True, help="URL base de la API, sin /api/v1")
    parser.add_argument("--ambiente", default="Dev", choices=["Dev", "QA", "Prod"])
    parser.add_argument("--tipo", default="plan", choices=["plan", "apply", "despliegue"])
    parser.add_argument("--resultado", help="Cómo terminó un apply o un despliegue")
    parser.add_argument("--huella", help="SHA-256 del plan aplicado (apply)")
    parser.add_argument("--aprobaciones", help="JSON de `gh api .../actions/runs/<id>/approvals`")
    parser.add_argument("--pr", type=int, help="Número del pull request")
    parser.add_argument("--seco", action="store_true", help="Solo muestra qué registraría")
    args = parser.parse_args(argv)
    entorno = os.environ if entorno is None else entorno
    ahora = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")

    if args.tipo == "plan":
        try:
            with open(args.veredicto or "", encoding="utf-8") as archivo:
                veredicto = json.load(archivo)
            if not isinstance(veredicto, dict):
                raise ValueError("no es un objeto")
        except (OSError, ValueError):
            # Sin veredicto legible la corrida también se registra, como error.
            veredicto = {"resultado": "error"}
        cuerpo = a_ejecucion(veredicto, entorno, args.ambiente, args.pr, ahora)
    else:
        try:
            cuerpo = a_ejecucion_con_aprobacion(
                args.tipo,
                args.resultado or "",
                entorno,
                args.ambiente,
                ahora,
                huella=args.huella,
                aprobaciones=leer_aprobaciones(args.aprobaciones),
            )
        except ValueError as error:
            print(f"error: {error}; no se registra", file=sys.stderr)
            return 2
    if args.seco:
        print(json.dumps(cuerpo, ensure_ascii=False, indent=2))
        return 0

    token = entorno.get("API_TOKEN", "").strip()
    if not token:
        print("error: falta API_TOKEN", file=sys.stderr)
        return 2
    try:
        estado, _ = pedir_fn(f"{args.api.rstrip('/')}/api/v1/ejecuciones", token, "POST", cuerpo)
    except urllib.error.HTTPError as error:
        # Sin el token en el mensaje: es una credencial.
        print(f"error: la API respondió {error.code} en {error.url}", file=sys.stderr)
        return 1
    except urllib.error.URLError as error:
        print(f"error: no se pudo llegar a la API ({error.reason})", file=sys.stderr)
        return 1

    print(f"Corrida {cuerpo['clave']} registrada como «{cuerpo['resultado']}» ({'nueva' if estado == 201 else 'ya existía'}).")
    return 0


if __name__ == "__main__":
    sys.exit(principal())
