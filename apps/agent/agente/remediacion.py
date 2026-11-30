"""PR de remediación (RF-05, DEV-50).

El modelo solo sugiere ``proponer_pr``; el cambio de Terraform lo escribe este
módulo con una **plantilla fija por control**, nunca con texto del modelo:

- CO-NET-01: en la regla de firewall señalada, ``0.0.0.0/0`` pasa al rango de
  Identity-Aware Proxy (35.235.240.0/20) y ``::/0`` se quita.
- CO-TAG-01: el recurso señalado recibe el mapa de etiquetas que ya existe en
  su directorio (``local.etiquetas`` o ``var.etiquetas``). Los valores no se
  inventan.

Las plantillas son conservadoras. Si el recurso no se encuentra sin ambigüedad
en ``infra/``, o el cambio dejaría de ser mecánico (rangos en variables, una
regla que también abre otros puertos, etiquetas que ya vienen de una
variable), se omite con el motivo. Un control sin plantilla se omite como
«sin plantilla segura».

Del lado de git: rama ``remediacion/<control>-<hash>``, commit, push de esa
rama y ``gh pr create``. Nunca empuja a ``main``, nunca fusiona y no hace nada
si el árbol de trabajo tiene cambios. El PR pasa por la misma compuerta que
cualquier otro. Con ``simular`` solo se muestra el diff y el texto del PR, sin
llamar a git ni a gh.
"""

from __future__ import annotations

import difflib
import hashlib
import re
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Literal

from .acciones import _celda
from .catalogo import RAIZ_REPO
from .esquemas import Clasificacion, Decision

RANGO_IAP = "35.235.240.0/20"
ABIERTOS = {"0.0.0.0/0", "::/0"}
PUERTOS_ADMINISTRACION = {"22", "3389"}
RAMAS_PROTEGIDAS = {"main", "master"}
SIN_PLANTILLA = "sin plantilla segura"
AVISO = "Este PR lo propuso el agente; no se fusiona solo y pasa por la misma compuerta."

# Los mismos tipos que evalúa CO-TAG-01 (infra/policies/mappings.yaml).
TIPOS_ETIQUETABLES = {
    "google_compute_instance",
    "google_compute_disk",
    "google_sql_database_instance",
    "google_storage_bucket",
    "google_kms_crypto_key",
    "google_secret_manager_secret",
    "google_cloud_run_v2_service",
    "google_artifact_registry_repository",
}
REFERENCIAS_ETIQUETAS = ("local.etiquetas", "var.etiquetas")

EstadoPropuesta = Literal["simulado", "propuesto", "omitido", "error"]
Ejecutor = Callable[..., subprocess.CompletedProcess]


class Omitido(Exception):
    """La plantilla no puede aplicarse sin adivinar; el texto es el motivo."""


class ErrorGit(Exception):
    """Un comando de git o gh falló, o se intentó algo prohibido."""


@dataclass
class Propuesta:
    control: str
    recurso: str | None
    violaciones: list[str]
    estado: EstadoPropuesta = "omitido"
    motivo: str | None = None
    archivo: str | None = None
    diff: str = ""
    rama: str | None = None
    titulo: str | None = None
    cuerpo: str | None = None
    url: str | None = None
    clasificaciones: list[Clasificacion] = field(default_factory=list, repr=False)


# --- Lectura de HCL -----------------------------------------------------------
#
# No hay un parser de HCL en las dependencias, y para estas plantillas basta con
# saber dónde empieza y termina cada bloque y atributo. ``_enmascarar`` deja el
# texto del mismo largo pero con el contenido de cadenas, heredocs y
# comentarios en blanco: así las llaves y corchetes que quedan son código.


def _enmascarar(texto: str) -> str:
    salida = list(texto)
    n = len(texto)

    def blanquear(desde: int, hasta: int) -> None:
        for k in range(desde, min(hasta, n)):
            if salida[k] != "\n":
                salida[k] = " "

    def cadena(i: int) -> int:
        """i apunta a la comilla de apertura; devuelve el índice tras la de cierre."""
        j = i + 1
        while j < n:
            c = texto[j]
            if c == "\\":
                j += 2
                continue
            if c == '"':
                blanquear(i + 1, j)
                return j + 1
            if c in "$%" and texto[j + 1 : j + 2] == "{":
                j = interpolacion(j + 2)
                continue
            if c == "\n":  # cadena sin cerrar: se corta en la línea
                break
            j += 1
        blanquear(i + 1, j)
        return j

    def interpolacion(j: int) -> int:
        profundidad = 1
        while j < n and profundidad:
            c = texto[j]
            if c == '"':
                j = cadena(j)
                continue
            if c == "{":
                profundidad += 1
            elif c == "}":
                profundidad -= 1
            j += 1
        return j

    i = 0
    while i < n:
        c = texto[i]
        if c == "#" or texto.startswith("//", i):
            fin = texto.find("\n", i)
            fin = n if fin == -1 else fin
            blanquear(i, fin)
            i = fin
        elif texto.startswith("/*", i):
            fin = texto.find("*/", i + 2)
            fin = n if fin == -1 else fin + 2
            blanquear(i, fin)
            i = fin
        elif c == '"':
            i = cadena(i)
        elif texto.startswith("<<", i) and (m := re.match(r"<<-?([A-Za-z_]\w*)[ \t]*\n", texto[i:])):
            marcador = m.group(1)
            cierre = re.compile(rf"^[ \t]*{marcador}[ \t]*$", re.M)
            inicio = i + m.end()
            fin_m = cierre.search(texto, inicio)
            fin = n if fin_m is None else fin_m.end()
            blanquear(inicio, fin)
            i = fin
        else:
            i += 1
    return "".join(salida)


def _cierre(mascara: str, abre: int) -> int:
    """Índice de la llave que cierra la que está en ``abre``."""
    profundidad = 0
    for k in range(abre, len(mascara)):
        if mascara[k] == "{":
            profundidad += 1
        elif mascara[k] == "}":
            profundidad -= 1
            if profundidad == 0:
                return k
    raise Omitido("el archivo tiene llaves sin cerrar")


@dataclass(frozen=True)
class Elemento:
    """Un atributo (``nombre = …``) o bloque (``nombre {…}``) directo de un bloque."""

    tipo: Literal["atributo", "bloque"]
    nombre: str
    inicio: int  # inicio de la línea
    fin: int  # índice del salto de línea que lo termina (o del cierre del padre)


_ATRIBUTO = re.compile(r"[ \t]*([A-Za-z_][\w-]*)[ \t]*=(?![=>])")
_BLOQUE = re.compile(r'[ \t]*([A-Za-z_][\w-]*)(?:[ \t]+"[^"\n]*")*[ \t]*\{')


def _elementos(mascara: str, abre: int, cierra: int) -> list[Elemento]:
    elementos = []
    i = mascara.find("\n", abre, cierra)
    i = cierra if i == -1 else i + 1
    while i < cierra:
        fin_linea = mascara.find("\n", i, cierra)
        fin_linea = cierra if fin_linea == -1 else fin_linea
        linea = mascara[i:fin_linea]
        m_attr = _ATRIBUTO.match(linea)
        m_bloque = None if m_attr else _BLOQUE.match(linea)
        if not (m_attr or m_bloque):
            i = fin_linea + 1
            continue
        j, profundidad = i, 0
        while j < cierra:
            c = mascara[j]
            if c in "{[(":
                profundidad += 1
            elif c in "}])":
                profundidad -= 1
            elif c == "\n" and profundidad <= 0:
                break
            j += 1
        m = m_attr or m_bloque
        elementos.append(Elemento("atributo" if m_attr else "bloque", m.group(1), i, j))
        i = j + 1
    return elementos


def _llaves_de(mascara: str, elemento: Elemento) -> tuple[int, int]:
    abre = mascara.index("{", elemento.inicio, elemento.fin + 1)
    return abre, _cierre(mascara, abre)


def _valor(texto: str, elemento: Elemento) -> str:
    """El texto a la derecha del ``=`` de un atributo."""
    igual = texto.index("=", elemento.inicio, elemento.fin)
    return texto[igual + 1 : elemento.fin].strip()


def _lista_literal(valor: str) -> list[str] | None:
    """``["a", "b"]`` → ["a", "b"]; None si hay variables, expresiones o comentarios."""
    cadena = r'"[^"\\$%{}\n]*"'
    if not re.fullmatch(rf"\[\s*(?:{cadena}\s*,\s*)*(?:{cadena}\s*,?\s*)?\]", valor):
        return None
    return re.findall(r'"([^"]*)"', valor)


# --- Localizar el recurso -----------------------------------------------------

_DIRECCION = re.compile(r"((?:module\.[\w-]+(?:\[[^\]]+\])?\.)*)([a-z0-9_]+)\.([\w-]+)(?:\[[^\]]+\])?")


@dataclass(frozen=True)
class Ubicacion:
    archivo: Path
    tipo: str
    nombre: str
    abre: int
    cierra: int


def _relativa(ruta: Path, raiz: Path) -> str:
    try:
        return str(ruta.resolve().relative_to(raiz.resolve()))
    except ValueError:
        return str(ruta)


def _fuentes_de_modulo(directorio: Path, modulo: str, raiz: Path) -> set[Path]:
    fuentes = set()
    patron = re.compile(rf'^[ \t]*module[ \t]+"{re.escape(modulo)}"[ \t]*\{{', re.M)
    for archivo in sorted(directorio.glob("*.tf")):
        texto = archivo.read_text(encoding="utf-8")
        mascara = _enmascarar(texto)
        for m in patron.finditer(texto):
            if mascara[m.start() + m.group(0).index("module")] != "m":  # comentado
                continue
            abre = m.end() - 1
            for e in _elementos(mascara, abre, _cierre(mascara, abre)):
                if e.tipo == "atributo" and e.nombre == "source":
                    fuente = re.fullmatch(r'"(\.{1,2}/[^"]*)"', _valor(texto, e))
                    if not fuente:
                        raise Omitido(f'module "{modulo}" no viene de una ruta local del repositorio')
                    destino = (directorio / fuente.group(1)).resolve()
                    if raiz.resolve() not in destino.parents:
                        raise Omitido(f'module "{modulo}" apunta fuera del repositorio')
                    fuentes.add(destino)
    return fuentes


def localizar(raiz: Path, recurso: str | None) -> Ubicacion:
    """El bloque ``resource`` de una dirección del plan, o ``Omitido`` si no es único."""
    if not recurso:
        raise Omitido("la violación no cita un recurso")
    m = _DIRECCION.fullmatch(recurso)
    if not m or recurso.startswith("data.") or ".data." in recurso:
        raise Omitido(f"«{recurso}» no es la dirección de un recurso administrado")
    modulos = re.findall(r"module\.([\w-]+)", m.group(1))
    tipo, nombre = m.group(2), m.group(3)

    ambientes = raiz / "infra" / "environments"
    directorios = {d.resolve() for d in sorted(ambientes.iterdir()) if d.is_dir()} if ambientes.is_dir() else set()
    for modulo in modulos:
        siguientes: set[Path] = set()
        for d in sorted(directorios):
            siguientes |= _fuentes_de_modulo(d, modulo, raiz)
        if not siguientes:
            raise Omitido(f'no se encontró module "{modulo}" en infra/environments')
        directorios = siguientes

    patron = re.compile(rf'^[ \t]*resource[ \t]+"{re.escape(tipo)}"[ \t]+"{re.escape(nombre)}"[ \t]*\{{', re.M)
    hallados = []
    for d in sorted(directorios):
        for archivo in sorted(d.glob("*.tf")):
            texto = archivo.read_text(encoding="utf-8")
            mascara = _enmascarar(texto)
            for coincidencia in patron.finditer(texto):
                inicio = coincidencia.group(0).index("resource") + coincidencia.start()
                if mascara[inicio] != "r":  # está dentro de un comentario o cadena
                    continue
                abre = coincidencia.end() - 1
                hallados.append(Ubicacion(archivo, tipo, nombre, abre, _cierre(mascara, abre)))
    if not hallados:
        raise Omitido(
            f'no se encontró resource "{tipo}" "{nombre}" en infra/; '
            "la dirección no corresponde a este repositorio"
        )
    if len(hallados) > 1:
        lugares = ", ".join(_relativa(h.archivo, raiz) for h in hallados)
        raise Omitido(f'resource "{tipo}" "{nombre}" es ambiguo: aparece en {lugares}')
    return hallados[0]


# --- Plantillas ---------------------------------------------------------------


def _insertar_atributo(texto: str, mascara: str, abre: int, cierra: int, clave: str, valor: str) -> str:
    """Agrega ``clave = valor`` tras los atributos iniciales del bloque, alineado como terraform fmt."""
    elementos = _elementos(mascara, abre, cierra)
    iniciales = []
    for e in elementos:
        if e.tipo == "bloque":
            break
        iniciales.append(e)

    if not iniciales:
        linea_abre = texto.rfind("\n", 0, abre) + 1
        sangria = re.match(r"[ \t]*", texto[linea_abre:]).group(0) + "  "
        fin = texto.find("\n", abre)
        return texto[:fin] + f"\n{sangria}{clave} = {valor}" + texto[fin:]

    ultimo = iniciales[-1]
    sangria = re.match(r"[ \t]*", texto[ultimo.inicio :]).group(0)

    # terraform fmt alinea el «=» de atributos de una línea consecutivos.
    grupo: list[Elemento] = []
    for e in reversed(iniciales):
        de_una_linea = "\n" not in texto[e.inicio : e.fin]
        contiguo = not grupo or e.fin + 1 == grupo[0].inicio
        if not (de_una_linea and contiguo):
            break
        grupo.insert(0, e)
    if not grupo or grupo[-1] is not ultimo:
        return texto[: ultimo.fin] + f"\n{sangria}{clave} = {valor}" + texto[ultimo.fin :]

    ancho = max(len(clave), *(len(e.nombre) for e in grupo))
    lineas = [f"{sangria}{e.nombre.ljust(ancho)} = {_valor(texto, e)}" for e in grupo]
    lineas.append(f"{sangria}{clave.ljust(ancho)} = {valor}")
    return texto[: grupo[0].inicio] + "\n".join(lineas) + texto[ultimo.fin :]


def _referencia_etiquetas(directorio: Path) -> str | None:
    """``local.etiquetas`` si el directorio lo define; si no, ``var.etiquetas``."""
    tiene_variable = False
    for archivo in sorted(directorio.glob("*.tf")):
        texto = archivo.read_text(encoding="utf-8")
        mascara = _enmascarar(texto)
        for m in re.finditer(r"^locals[ \t]*\{", mascara, re.M):
            abre = m.end() - 1
            if any(e.nombre == "etiquetas" for e in _elementos(mascara, abre, _cierre(mascara, abre))):
                return "local.etiquetas"
        if re.search(r'^variable[ \t]+"etiquetas"[ \t]*\{', texto, re.M):
            tiene_variable = True
    return "var.etiquetas" if tiene_variable else None


def plantilla_tag01(texto: str, ubicacion: Ubicacion) -> tuple[str, str]:
    """CO-TAG-01: el recurso toma el mapa de etiquetas de su directorio."""
    if ubicacion.tipo not in TIPOS_ETIQUETABLES:
        raise Omitido(f"{ubicacion.tipo} no es un tipo etiquetable de CO-TAG-01")
    mascara = _enmascarar(texto)
    abre, cierra = ubicacion.abre, ubicacion.cierra
    clave = "labels"
    if ubicacion.tipo == "google_sql_database_instance":
        # Cloud SQL guarda sus etiquetas en settings.user_labels.
        ajustes = [e for e in _elementos(mascara, abre, cierra) if e.tipo == "bloque" and e.nombre == "settings"]
        if len(ajustes) != 1:
            raise Omitido("la instancia de Cloud SQL no tiene un único bloque settings")
        abre, cierra = _llaves_de(mascara, ajustes[0])
        clave = "user_labels"

    referencia = _referencia_etiquetas(ubicacion.archivo.parent)
    actuales = [e for e in _elementos(mascara, abre, cierra) if e.tipo == "atributo" and e.nombre == clave]
    if actuales:
        valor = _valor(texto, actuales[0])
        if valor in REFERENCIAS_ETIQUETAS or (referencia and valor.startswith(f"merge({referencia},")):
            raise Omitido(
                f"{clave} ya toma {valor}; si faltan etiquetas, faltan en los valores que recibe, no en el recurso"
            )
        if referencia is None or "\n" in valor:
            raise Omitido(f"{clave} ya tiene un valor propio; completarlo exige decidir los valores de las etiquetas")
        inicio = texto.index("=", actuales[0].inicio) + 1
        nuevo = texto[:inicio] + f" merge({referencia}, {valor})" + texto[actuales[0].fin :]
        return nuevo, f"`{clave}` se combina con `{referencia}`, que trae las cinco etiquetas obligatorias"

    if referencia is None:
        raise Omitido(
            f"no hay local.etiquetas ni var.etiquetas en {ubicacion.archivo.parent.name}/; no se inventan valores"
        )
    nuevo = _insertar_atributo(texto, mascara, abre, cierra, clave, referencia)
    return nuevo, f"Se agrega `{clave} = {referencia}`, el mapa con las cinco etiquetas obligatorias"


def plantilla_net01(texto: str, ubicacion: Ubicacion) -> tuple[str, str]:
    """CO-NET-01: el origen abierto a internet pasa al rango de IAP."""
    if ubicacion.tipo != "google_compute_firewall":
        raise Omitido(f"CO-NET-01 solo aplica a google_compute_firewall, no a {ubicacion.tipo}")
    mascara = _enmascarar(texto)
    elementos = _elementos(mascara, ubicacion.abre, ubicacion.cierra)
    atributos = {e.nombre: e for e in elementos if e.tipo == "atributo"}
    permisos = [e for e in elementos if e.tipo == "bloque" and e.nombre == "allow"]

    if any(e.tipo == "bloque" and e.nombre in ("deny", "dynamic") for e in elementos):
        raise Omitido("la regla tiene bloques deny o dynamic; no es una regla de permiso que se pueda acotar sola")
    if not permisos:
        raise Omitido("la regla no declara bloques allow")
    if "direction" in atributos and _valor(texto, atributos["direction"]) != '"INGRESS"':
        raise Omitido("la regla no es de entrada (direction ≠ \"INGRESS\")")
    if "source_ranges" not in atributos:
        raise Omitido("la regla no declara source_ranges")

    # Si la regla también abre otros puertos, pasarla a IAP los cerraría para
    # quien los usa. Partir la regla es una decisión de diseño, no una plantilla.
    for permiso in permisos:
        p_abre, p_cierra = _llaves_de(mascara, permiso)
        internos = {e.nombre: e for e in _elementos(mascara, p_abre, p_cierra) if e.tipo == "atributo"}
        if "ports" not in internos:
            continue  # todo el protocolo: acotarlo a IAP es estrictamente más seguro
        puertos = _lista_literal(_valor(texto, internos["ports"]))
        if puertos is None:
            raise Omitido("los puertos de la regla no son una lista literal; no se adivina su valor")
        otros = sorted(set(puertos) - PUERTOS_ADMINISTRACION)
        if otros:
            raise Omitido(f"la regla también abre {', '.join(otros)}; separarla requiere decisión humana")

    origen = atributos["source_ranges"]
    rangos = _lista_literal(_valor(texto, origen))
    if rangos is None:
        raise Omitido("source_ranges no es una lista literal (usa variables o expresiones); no se adivina su valor")
    if not ABIERTOS & set(rangos):
        raise Omitido("source_ranges ya no contiene 0.0.0.0/0 ni ::/0; no hay nada que cambiar")

    nuevos: list[str] = []
    for rango in rangos:
        reemplazo = RANGO_IAP if rango in ABIERTOS else rango
        if reemplazo not in nuevos:
            nuevos.append(reemplazo)
    igual = texto.index("=", origen.inicio, origen.fin)
    lista = "[" + ", ".join(f'"{r}"' for r in nuevos) + "]"
    nuevo = texto[: igual + 1] + " " + lista + texto[origen.fin :]
    return nuevo, f"`source_ranges` pasa de {', '.join(sorted(ABIERTOS & set(rangos)))} al rango de IAP ({RANGO_IAP})"


PLANTILLAS: dict[str, Callable[[str, Ubicacion], tuple[str, str]]] = {
    "CO-NET-01": plantilla_net01,
    "CO-TAG-01": plantilla_tag01,
}


# --- Armar las propuestas -----------------------------------------------------


def _candidatas(decision: Decision) -> list[Propuesta]:
    """Una propuesta por pareja control-recurso con ``proponer_pr``.

    El 22 y el 3389 de la misma regla son dos violaciones, pero un solo cambio.
    """
    grupos: dict[tuple[str, str | None], Propuesta] = {}
    for c in decision.clasificaciones:
        if c.accion_sugerida != "proponer_pr":
            continue
        p = grupos.setdefault((c.control, c.recurso), Propuesta(c.control, c.recurso, []))
        p.violaciones.append(c.violacion)
        p.clasificaciones.append(c)
    return list(grupos.values())


def _rama(decision: Decision, control: str, recurso: str | None) -> str:
    huella = hashlib.sha256(f"{control}|{recurso}|{decision.hash_entradas}".encode()).hexdigest()[:8]
    return f"remediacion/{control.lower()}-{huella}"


def _cuerpo(decision: Decision, p: Propuesta, descripcion: str) -> str:
    c = p.clasificaciones[0]
    cerca = "~~~~" if "```" in p.diff else "```"
    lineas = [
        "## Violación",
        "",
        f"- Control: **{c.control}** · {_celda(c.titulo_control)} · severidad {c.severidad}",
        f"- Recurso: `{(p.recurso or '—').replace('`', '')}`",
        f"- Hallazgo(s): {', '.join(p.violaciones)} · ejecución `{decision.ejecucion_id}` · commit `{decision.commit}`",
    ]
    lineas += [f"- Compuerta: {_celda(x.mensaje)}" for x in p.clasificaciones]
    lineas += [
        "",
        "## Explicación del agente",
        "",
        _celda(c.explicacion),
        "",
        f"Riesgo: {_celda(c.riesgo)}",
        "",
        "## Cambio propuesto",
        "",
        f"{descripcion}, en `{p.archivo}`. El cambio lo hace una plantilla fija por control, no el modelo.",
    ]
    if "/modules/" in f"/{p.archivo}":
        lineas += ["", "El recurso vive en un módulo: el cambio aplica a todos los ambientes que lo usan."]
    lineas += ["", f"{cerca}diff", p.diff.rstrip("\n"), cerca, "", f"> {AVISO}", ""]
    return "\n".join(lineas)


def preparar(decision: Decision, raiz: Path = RAIZ_REPO) -> list[tuple[Propuesta, str | None]]:
    """Aplica las plantillas en memoria. Devuelve cada propuesta y el texto nuevo del archivo."""
    if decision.estado != "analizado":
        return []
    resultado = []
    for p in _candidatas(decision):
        nuevo = None
        try:
            plantilla = PLANTILLAS.get(p.control)
            if plantilla is None:
                raise Omitido(SIN_PLANTILLA)
            ubicacion = localizar(raiz, p.recurso)
            original = ubicacion.archivo.read_text(encoding="utf-8")
            nuevo, descripcion = plantilla(original, ubicacion)
            p.archivo = _relativa(ubicacion.archivo, raiz)
            p.diff = "".join(
                difflib.unified_diff(
                    original.splitlines(keepends=True),
                    nuevo.splitlines(keepends=True),
                    fromfile=f"a/{p.archivo}",
                    tofile=f"b/{p.archivo}",
                )
            )
            p.rama = _rama(decision, p.control, p.recurso)
            p.titulo = f"fix(infra): remediar {p.control} en {p.recurso}"
            p.cuerpo = _cuerpo(decision, p, descripcion)
        except Omitido as motivo:
            p.estado, p.motivo, nuevo = "omitido", str(motivo), None
        resultado.append((p, nuevo))
    return resultado


# --- git y gh -----------------------------------------------------------------


def _vigilar(argumentos: list[str]) -> None:
    """Última barrera: nada de fusionar ni de empujar a una rama protegida."""
    if argumentos[:2] == ["git", "merge"] or (argumentos[:1] == ["gh"] and "merge" in argumentos):
        raise ErrorGit("el agente nunca fusiona")
    if argumentos[:2] == ["git", "push"]:
        for a in argumentos[2:]:
            destino = a.split(":")[-1].removeprefix("refs/heads/")
            if destino in RAMAS_PROTEGIDAS or a.startswith(("-f", "--force", "--mirror", "--all")):
                raise ErrorGit(f"push prohibido: {' '.join(argumentos)}")


def _correr(ejecutor: Ejecutor, argumentos: list[str], raiz: Path) -> str:
    _vigilar(argumentos)
    r = ejecutor(argumentos, cwd=raiz, capture_output=True, text=True, check=False)
    if r.returncode != 0:
        detalle = (r.stderr or r.stdout or "").strip().splitlines()
        raise ErrorGit(f"{' '.join(argumentos[:3])} falló: {detalle[-1] if detalle else r.returncode}")
    return r.stdout or ""


def proponer(
    decision: Decision,
    *,
    raiz: Path = RAIZ_REPO,
    simular: bool = False,
    base: str = "main",
    remoto: str = "origin",
    ejecutor: Ejecutor = subprocess.run,
) -> list[Propuesta]:
    """Prepara las remediaciones y, si no es simulación, abre un PR por cada una."""
    preparadas = preparar(decision, raiz)
    aplicables = [(p, nuevo) for p, nuevo in preparadas if nuevo is not None]
    if simular or not aplicables:
        for p, _ in aplicables:
            p.estado = "simulado"
        return [p for p, _ in preparadas]

    try:
        sucio = _correr(ejecutor, ["git", "status", "--porcelain"], raiz)
        if sucio.strip():
            raise ErrorGit("el árbol de trabajo tiene cambios sin commit; no se propone nada")
        rama_original = _correr(ejecutor, ["git", "rev-parse", "--abbrev-ref", "HEAD"], raiz).strip()
        commit_original = _correr(ejecutor, ["git", "rev-parse", "HEAD"], raiz).strip()
    except ErrorGit as error:
        for p, _ in aplicables:
            p.estado, p.motivo = "error", str(error)
        return [p for p, _ in preparadas]
    regresar = ["git", "switch", rama_original] if rama_original != "HEAD" else ["git", "switch", "--detach", commit_original]

    for i, (p, nuevo) in enumerate(aplicables):
        assert p.rama and p.archivo and p.titulo and p.cuerpo
        if p.rama in RAMAS_PROTEGIDAS or not p.rama.startswith("remediacion/"):
            p.estado, p.motivo = "error", f"rama no permitida: {p.rama}"
            continue
        try:
            _correr(ejecutor, ["git", "switch", "-c", p.rama], raiz)
        except ErrorGit as error:
            p.estado, p.motivo = "error", str(error)
            continue
        try:
            (raiz / p.archivo).write_text(nuevo, encoding="utf-8")
            _correr(ejecutor, ["git", "add", "--", p.archivo], raiz)
            mensaje = (
                f"Hallazgo(s) {', '.join(p.violaciones)} de la ejecución {decision.ejecucion_id}.\n"
                f"Plantilla determinista de {p.control} sobre {p.recurso}. {AVISO}"
            )
            _correr(ejecutor, ["git", "commit", "-m", p.titulo, "-m", mensaje], raiz)
            _correr(ejecutor, ["git", "push", "-u", remoto, p.rama], raiz)
            p.url = _correr(
                ejecutor,
                ["gh", "pr", "create", "--base", base, "--head", p.rama, "--title", p.titulo, "--body", p.cuerpo],
                raiz,
            ).strip()
            p.estado = "propuesto"
        except ErrorGit as error:
            p.estado, p.motivo = "error", str(error)
        # Si algo falló antes del commit, el archivo quedó modificado: se
        # restaura para no arrastrarlo a la rama original.
        ejecutor(["git", "checkout", "--", p.archivo], cwd=raiz, capture_output=True, text=True, check=False)
        try:
            _correr(ejecutor, regresar, raiz)
        except ErrorGit as error:
            # Sin volver a la rama original no se sigue tocando el repositorio.
            p.motivo = (p.motivo + "; " if p.motivo else "") + str(error)
            for q, _ in aplicables[i + 1 :]:
                q.estado, q.motivo = "error", "se detuvo: no se pudo volver a la rama original"
            break
    return [p for p, _ in preparadas]


def imprimir(propuestas: list[Propuesta], simular: bool, salida=None) -> None:
    """Resumen para la CLI. En simulación, el diff y el texto del PR completos."""
    salida = salida or sys.stdout
    if not propuestas:
        print("remediación: ninguna violación con acción proponer_pr", file=salida)
    for p in propuestas:
        cabecera = f"remediación {p.control} · {p.recurso or '—'} ({', '.join(p.violaciones)}): {p.estado}"
        if p.estado in ("omitido", "error"):
            print(f"{cabecera} — {p.motivo}", file=salida)
            continue
        print(f"{cabecera} · rama {p.rama}" + (f" · {p.url}" if p.url else ""), file=salida)
        if simular:
            print(f"\n--- título del PR ---\n{p.titulo}\n\n--- cuerpo del PR ---\n{p.cuerpo}", file=salida)
