"""Registra en la API los hallazgos de un veredicto real de la compuerta (DEV-43).

Cuando la compuerta bloquea un pull request, su veredicto (`veredicto.json`,
artefacto `veredicto-<PR>` de plan.yml) lista cada violación. Este script
convierte cada una en un hallazgo y la registra con POST /api/v1/hallazgos,
para que el dashboard muestre incumplimientos que de verdad detectó el
pipeline, no datos de ejemplo.

    python3 scripts/hallazgos/cargar_veredicto.py veredicto.json \\
        --api https://api-mdc-dev-....run.app --pr 47 --seco
    API_TOKEN=... python3 scripts/hallazgos/cargar_veredicto.py veredicto.json \\
        --api https://api-mdc-dev-....run.app --pr 47

- El título y la severidad salen del catálogo que sirve la API (el mismo
  mappings.yaml que evalúa la compuerta): nunca se inventan aquí.
- Cada hallazgo lleva una Idempotency-Key derivada del PR, el control, el
  recurso y el mensaje: correr el script dos veces, o volver a evaluar el
  mismo PR con más commits, no duplica nada.
- API_TOKEN es el token de la sesión de quien lo corre (rol Compliance Lead o
  Pipeline), no una contraseña: el script nunca pide ni guarda contraseñas.
  Ver docs/despliegue.md, paso 6.

Solo usa la biblioteca estándar, como el resto de scripts/.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import urllib.error
import urllib.request
from dataclasses import dataclass

SEVERIDADES = {"Crítica", "Alta", "Media", "Baja"}
# El recurso es lo primero que va entre comillas simples en el mensaje de cada
# control: "CO-NET-01: la regla 'google_compute_firewall.ssh' expone...".
RECURSO = re.compile(r"'([^']+)'")


@dataclass(frozen=True)
class Violacion:
    control: str
    recurso: str
    mensaje: str


def leer_violaciones(veredicto: dict) -> list[Violacion]:
    """Las violaciones del veredicto. Sin recurso identificable no hay hallazgo."""
    violaciones = []
    for v in veredicto.get("violaciones", []):
        mensaje = v.get("mensaje", "")
        coincidencia = RECURSO.search(mensaje)
        if coincidencia is None:
            print(f"::warning::sin recurso en el mensaje, se omite: {mensaje}", file=sys.stderr)
            continue
        violaciones.append(Violacion(v.get("control", ""), coincidencia.group(1), mensaje))
    return violaciones


def clave_idempotencia(origen: str, v: Violacion) -> str:
    """Igual para la misma violación del mismo veredicto: un reintento no duplica."""
    texto = "|".join([origen, v.control, v.recurso, v.mensaje])
    return "veredicto-" + hashlib.sha256(texto.encode("utf-8")).hexdigest()[:40]


def a_hallazgo(v: Violacion, catalogo: dict[str, dict], ambiente: str) -> dict | None:
    control = catalogo.get(v.control)
    if control is None or control.get("severidad") not in SEVERIDADES:
        print(f"::warning::{v.control} no está en el catálogo de la API, se omite", file=sys.stderr)
        return None
    return {
        "control": v.control,
        "titulo": control["titulo"],
        "recurso": v.recurso,
        "severidad": control["severidad"],
        "ambiente": ambiente,
        "origen": "Plan",
        "mensaje": v.mensaje,
    }


def pedir(url: str, token: str, metodo: str = "GET", cuerpo: dict | None = None, clave: str | None = None):
    cabeceras = {"Authorization": f"Bearer {token}", "Accept": "application/json"}
    datos = None
    if cuerpo is not None:
        cabeceras["Content-Type"] = "application/json"
        datos = json.dumps(cuerpo, ensure_ascii=False).encode("utf-8")
    if clave is not None:
        cabeceras["Idempotency-Key"] = clave
    peticion = urllib.request.Request(url, data=datos, headers=cabeceras, method=metodo)
    with urllib.request.urlopen(peticion, timeout=20) as respuesta:
        return respuesta.status, json.loads(respuesta.read() or b"{}")


def principal(argv: list[str] | None = None, pedir_fn=pedir) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("veredicto", help="veredicto.json del artefacto de plan.yml")
    parser.add_argument("--api", required=True, help="URL base de la API, sin /api/v1")
    parser.add_argument("--ambiente", default="Dev", choices=["Dev", "QA", "Prod"])
    parser.add_argument("--pr", help="Número del PR, para que la clave distinga veredictos")
    parser.add_argument("--seco", action="store_true", help="Solo muestra qué registraría")
    args = parser.parse_args(argv)

    with open(args.veredicto, encoding="utf-8") as archivo:
        veredicto = json.load(archivo)
    if veredicto.get("resultado") != "bloqueado":
        print(f"El veredicto es «{veredicto.get('resultado')}»: no hay violaciones que registrar.")
        return 0

    violaciones = leer_violaciones(veredicto)
    # Con PR, la clave no lleva el commit: la misma violación del mismo PR es
    # el mismo hallazgo aunque el PR reciba más commits. Con el commit en la
    # clave, cada corrida de un PR bloqueado duplicaba todos sus hallazgos.
    # Sin PR (corrida a mano) el commit es lo único que distingue un veredicto
    # de otro.
    origen = f"pr-{args.pr}" if args.pr else f"sin-pr|{veredicto.get('commit', '')}"
    if args.seco:
        for v in violaciones:
            print(f"{v.control}  {v.recurso}  ({clave_idempotencia(origen, v)})")
        print(f"{len(violaciones)} violaciones; sin --seco se registrarían en {args.api}")
        return 0

    token = os.environ.get("API_TOKEN", "").strip()
    if not token:
        print("error: falta API_TOKEN (ver docs/despliegue.md, paso 6)", file=sys.stderr)
        return 2

    base = args.api.rstrip("/") + "/api/v1"
    try:
        _, respuesta = pedir_fn(f"{base}/controles", token)
        catalogo = {c["codigo"]: c for c in respuesta.get("controles", [])}
        creados = existentes = 0
        for v in violaciones:
            hallazgo = a_hallazgo(v, catalogo, args.ambiente)
            if hallazgo is None:
                continue
            estado, _ = pedir_fn(f"{base}/hallazgos", token, "POST", hallazgo, clave_idempotencia(origen, v))
            if estado == 201:
                creados += 1
            else:
                existentes += 1
    except urllib.error.HTTPError as error:
        # Sin el token en el mensaje: es una credencial.
        print(f"error: la API respondió {error.code} en {error.url}", file=sys.stderr)
        return 1
    except urllib.error.URLError as error:
        print(f"error: no se pudo llegar a la API ({error.reason})", file=sys.stderr)
        return 1

    print(f"Registrados: {creados} nuevos, {existentes} ya existían.")
    return 0


if __name__ == "__main__":
    sys.exit(principal())
