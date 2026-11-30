"""Registra en la API una corrida de plan.yml (historial del pipeline, DEV-43).

La API guarda cada corrida en `/api/v1/ejecuciones` para que un auditor la
consulte. Este script arma el registro a partir del veredicto de la compuerta
y de las variables que GitHub Actions pone en el runner, y lo envía.

    API_TOKEN=... python3 scripts/hallazgos/registrar_corrida.py veredicto.json \\
        --api https://api-mdc-dev-....run.app --pr 47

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
import sys
import urllib.error

# El script vecino se importa por su carpeta y no por el directorio actual: así
# funciona igual lanzado desde la raíz del repositorio o con `python3 -I`.
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cargar_veredicto import leer_violaciones, pedir  # noqa: E402

RESULTADOS_DE_PLAN = {"conforme", "bloqueado", "error"}
MAX_RECURSOS = 200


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
    parser.add_argument("veredicto", help="veredicto.json de policy_check.sh")
    parser.add_argument("--api", required=True, help="URL base de la API, sin /api/v1")
    parser.add_argument("--ambiente", default="Dev", choices=["Dev", "QA", "Prod"])
    parser.add_argument("--pr", type=int, help="Número del pull request")
    parser.add_argument("--seco", action="store_true", help="Solo muestra qué registraría")
    args = parser.parse_args(argv)
    entorno = os.environ if entorno is None else entorno

    try:
        with open(args.veredicto, encoding="utf-8") as archivo:
            veredicto = json.load(archivo)
        if not isinstance(veredicto, dict):
            raise ValueError("no es un objeto")
    except (OSError, ValueError):
        # Sin veredicto legible la corrida también se registra, como error.
        veredicto = {"resultado": "error"}

    ahora = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")
    cuerpo = a_ejecucion(veredicto, entorno, args.ambiente, args.pr, ahora)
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
