"""Manda a la API la foto del inventario: lo que declara el estado de Terraform.

La pantalla de inventario muestra los recursos reales del ambiente. Este
script lee la salida de `terraform show -json` (del estado, no de un plan),
saca de cada recurso sus metadatos y reemplaza la foto del ambiente en la API.

    terraform show -json > "$RUNNER_TEMP/estado.json"
    API_TOKEN=... python3 scripts/hallazgos/cargar_inventario.py "$RUNNER_TEMP/estado.json" \\
        --api https://api-mdc-dev-....run.app --origen drift \\
        --modulos infra/environments/dev/main.tf

LISTA DE PERMITIDOS, no de prohibidos. El estado trae en claro llaves,
certificados, IPs privadas y correos. De cada recurso solo se copia:

    dirección, tipo, nombre, módulo, proveedor, ubicación y etiquetas

Un atributo que nadie pensó en revisar no sale, porque no está en la lista.
Es el mismo criterio que apps/agent/agente/sanitizar.py. La API vuelve a
recortar: su esquema no tiene dónde guardar otra cosa.

- Si la entrada no es un estado de Terraform, o no trae ningún recurso, no se
  envía nada: una foto vacía borraría el inventario que ya hay.
- API_TOKEN es un ID token de Google de ci-plan (rol Pipeline). No se imprime.
- No decide nada. Si falla, termina con código 1 y el workflow lo deja como
  aviso.

Solo usa la biblioteca estándar, como el resto de scripts/.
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
from cargar_veredicto import pedir  # noqa: E402

MAX_RECURSOS = 2000
MAX_ETIQUETAS = 64
RAIZ = "raíz"

# Atributos de los que puede salir el nombre, en orden. Son identificadores
# que el propio código de Terraform declara; ninguno es un valor secreto.
CAMPOS_NOMBRE = ("account_id", "secret_id", "name")
CAMPOS_UBICACION = ("zone", "region", "location")

MODULO = re.compile(r'module\s+"([^"]+)"\s*\{(.*?)^\}', re.S | re.M)
FUENTE = re.compile(r'^\s*source\s*=\s*"([^"]+)"', re.M)


def carpetas_de_modulos(ruta_main: str | None) -> dict[str, str]:
    """`module "red" { source = "../../modules/network" }` → {"red": "network"}.

    El estado solo conoce el nombre con que el ambiente llama a cada módulo;
    la carpeta de `infra/modules`, que es como se conoce al módulo aprobado,
    está en el código.
    """
    if not ruta_main:
        return {}
    try:
        with open(ruta_main, encoding="utf-8") as archivo:
            texto = archivo.read()
    except OSError:
        return {}
    carpetas = {}
    for nombre, cuerpo in MODULO.findall(texto):
        fuente = FUENTE.search(cuerpo)
        if fuente:
            carpetas[nombre] = fuente.group(1).rstrip("/").rsplit("/", 1)[-1]
    return carpetas


def _ultimo_tramo(valor: str) -> str:
    """`projects/1/secrets/x` → `x`; una zona como URL → su nombre."""
    return valor.rstrip("/").rsplit("/", 1)[-1]


def _texto(valor: object) -> str | None:
    return valor.strip() if isinstance(valor, str) and valor.strip() else None


def _nombre(recurso: dict, valores: dict) -> str:
    for campo in CAMPOS_NOMBRE:
        valor = _texto(valores.get(campo))
        if valor:
            return _ultimo_tramo(valor)[:200]
    # Sin nombre propio (una asignación de IAM, una API habilitada): el de
    # Terraform, con su índice si lo tiene.
    nombre = str(recurso.get("name") or "sin-nombre")
    indice = recurso.get("index")
    return (f"{nombre}[{indice}]" if indice is not None else nombre)[:200]


def _ubicacion(valores: dict) -> str | None:
    for campo in CAMPOS_UBICACION:
        valor = _texto(valores.get(campo))
        if valor:
            return _ultimo_tramo(valor)[:100]
    return None


def _etiquetas(valores: dict, sensibles: object) -> dict[str, str]:
    """Las etiquetas declaradas: `labels`, o `settings.user_labels` en Cloud SQL."""
    marcadas = sensibles if isinstance(sensibles, dict) else {}
    candidatas: object = None
    if marcadas.get("labels") is not True:
        candidatas = valores.get("labels")
    if not isinstance(candidatas, dict) or not candidatas:
        ajustes = valores.get("settings")
        primero = ajustes[0] if isinstance(ajustes, list) and ajustes and isinstance(ajustes[0], dict) else {}
        candidatas = primero.get("user_labels")
    if not isinstance(candidatas, dict):
        return {}
    limpias = {
        clave: valor
        for clave, valor in candidatas.items()
        if isinstance(clave, str) and isinstance(valor, str) and len(clave) <= 63 and len(valor) <= 63
    }
    return dict(sorted(limpias.items())[:MAX_ETIQUETAS])


def _modulo(direccion_modulo: str | None, carpetas: dict[str, str]) -> str:
    if not direccion_modulo:
        return RAIZ
    # module.red, module.kms["x"], module.a.module.b: cuenta el primero.
    llamado = re.sub(r"\[.*", "", direccion_modulo.split(".")[1]) if "." in direccion_modulo else direccion_modulo
    return carpetas.get(llamado, llamado)[:100]


def _proveedor(recurso: dict) -> str:
    return _ultimo_tramo(str(recurso.get("provider_name") or "desconocido"))[:100]


def _recorrer(modulo: dict):
    yield modulo.get("address"), modulo.get("resources") or []
    for hijo in modulo.get("child_modules") or []:
        if isinstance(hijo, dict):
            yield from _recorrer(hijo)


def leer_recursos(estado: dict, carpetas: dict[str, str]) -> list[dict]:
    """Los recursos administrados del estado, ya recortados a la lista de permitidos."""
    raiz = (estado.get("values") or {}).get("root_module")
    if not isinstance(raiz, dict):
        raise ValueError("no trae values.root_module: no parece salida de terraform show -json del estado")
    vistos: dict[str, dict] = {}
    for direccion_modulo, recursos in _recorrer(raiz):
        for recurso in recursos:
            if not isinstance(recurso, dict) or recurso.get("mode") != "managed":
                continue
            direccion = _texto(recurso.get("address"))
            tipo = _texto(recurso.get("type"))
            if not direccion or not tipo:
                continue
            valores = recurso.get("values") if isinstance(recurso.get("values"), dict) else {}
            vistos[direccion[:300]] = {
                "direccion": direccion[:300],
                "nombre": _nombre(recurso, valores),
                "tipo": tipo[:100],
                "modulo": _modulo(direccion_modulo, carpetas),
                "proveedor": _proveedor(recurso),
                "ubicacion": _ubicacion(valores),
                "etiquetas": _etiquetas(valores, recurso.get("sensitive_values")),
            }
    return [vistos[d] for d in sorted(vistos)][:MAX_RECURSOS]


def a_foto(recursos: list[dict], entorno: dict, origen: str, ahora: str) -> dict:
    corrida = entorno.get("GITHUB_RUN_ID", "local")
    servidor = entorno.get("GITHUB_SERVER_URL", "https://github.com")
    repositorio = entorno.get("GITHUB_REPOSITORY", "desconocido/desconocido")
    return {
        "origen": origen,
        "commit": str(entorno.get("GITHUB_SHA") or "desconocido")[:100],
        "url": f"{servidor}/{repositorio}/actions/runs/{corrida}",
        "tomadaEn": ahora,
        "recursos": recursos,
    }


def principal(argv: list[str] | None = None, pedir_fn=pedir, entorno: dict | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("estado", help="Salida de `terraform show -json` sobre el estado")
    parser.add_argument("--api", required=True, help="URL base de la API, sin /api/v1")
    parser.add_argument("--ambiente", default="Dev", choices=["Dev", "QA", "Prod"])
    parser.add_argument("--origen", default="manual", choices=["drift", "apply", "manual"])
    parser.add_argument("--modulos", help="main.tf del ambiente, para traducir cada módulo a su carpeta")
    parser.add_argument("--seco", action="store_true", help="Solo muestra qué enviaría")
    args = parser.parse_args(argv)
    entorno = os.environ if entorno is None else entorno

    try:
        with open(args.estado, encoding="utf-8") as archivo:
            estado = json.load(archivo)
        if not isinstance(estado, dict):
            raise ValueError("no es un objeto JSON")
        recursos = leer_recursos(estado, carpetas_de_modulos(args.modulos))
    except (OSError, ValueError) as error:
        print(f"error: no se pudo leer el estado ({error}); no se envía nada", file=sys.stderr)
        return 1
    if not recursos:
        # Un estado sin recursos casi siempre es un error de lectura. Mandarlo
        # dejaría el inventario vacío.
        print("error: el estado no trae recursos administrados; no se envía nada", file=sys.stderr)
        return 1

    ahora = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")
    foto = a_foto(recursos, entorno, args.origen, ahora)
    por_modulo: dict[str, int] = {}
    for recurso in recursos:
        por_modulo[recurso["modulo"]] = por_modulo.get(recurso["modulo"], 0) + 1
    detalle = ", ".join(f"{m} {n}" for m, n in sorted(por_modulo.items()))
    if args.seco:
        print(json.dumps(foto, ensure_ascii=False, indent=2))
        print(f"{len(recursos)} recursos ({detalle}); sin --seco se enviarían a {args.api}", file=sys.stderr)
        return 0

    token = entorno.get("API_TOKEN", "").strip()
    if not token:
        print("error: falta API_TOKEN", file=sys.stderr)
        return 2
    try:
        pedir_fn(f"{args.api.rstrip('/')}/api/v1/inventario/{args.ambiente}", token, "PUT", foto)
    except urllib.error.HTTPError as error:
        # Sin el token en el mensaje: es una credencial.
        print(f"error: la API respondió {error.code} en {error.url}", file=sys.stderr)
        return 1
    except urllib.error.URLError as error:
        print(f"error: no se pudo llegar a la API ({error.reason})", file=sys.stderr)
        return 1

    print(f"Inventario de {args.ambiente} enviado: {len(recursos)} recursos ({detalle}).")
    return 0


if __name__ == "__main__":
    sys.exit(principal())
