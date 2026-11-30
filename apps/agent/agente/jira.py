"""Escalamiento a Jira (RF-07, DEV-51).

Cuando el agente sugiere ``escalar_jira`` es porque no hay una remediación
segura que proponer en un PR: un secreto que hay que rotar, un permiso amplio
que decide el dueño de la cuenta, o algo que el modelo no supo corregir. Aquí
se abre un ticket para que una persona lo atienda.

Igual que el resto de ``acciones``, esto corre DESPUÉS de validar la decisión y
es código determinista: el modelo nunca llama a Jira, solo sugiere la acción.

- Un hallazgo = un ticket. Se identifica con la etiqueta ``hallazgo-<hash>``
  (control, recurso y ambiente). Si ya hay un ticket abierto con esa etiqueta,
  se le agrega un comentario en vez de abrir otro.
- Sin configuración no se hace nada y se dice por qué. Un fallo de Jira nunca
  tumba al agente: queda en el resumen, ticket por ticket.
- El token solo viaja en la cabecera de autenticación; nunca se imprime ni
  aparece en el resumen.
"""

from __future__ import annotations

import hashlib
import os
from dataclasses import dataclass, field
from typing import Any

import httpx

from .esquemas import Clasificacion, Decision

TIEMPO_JIRA = 10.0
TIPO_POR_DEFECTO = "Task"
ETIQUETA_BASE = "compliance-ops"

# Solo para pruebas: httpx.MockTransport en lugar de la red.
_TRANSPORTE: httpx.AsyncBaseTransport | None = None

_PRIORIDADES = {"Crítica": "Highest", "Alta": "High", "Media": "Medium", "Baja": "Low"}
_VARIABLES = ("JIRA_URL", "JIRA_EMAIL", "JIRA_TOKEN", "JIRA_PROYECTO")


@dataclass
class ResumenJira:
    """Qué pasó con cada hallazgo escalado. Nunca contiene el token."""

    creados: list[str] = field(default_factory=list)
    actualizados: list[str] = field(default_factory=list)
    fallidos: list[str] = field(default_factory=list)
    simulados: list[str] = field(default_factory=list)
    omitido: str | None = None

    def lineas(self) -> list[str]:
        if self.omitido:
            return [f"jira: no se escaló ({self.omitido})"]
        lineas = [
            f"jira: {len(self.creados)} creado(s), {len(self.actualizados)} comentado(s), "
            f"{len(self.fallidos)} fallido(s)"
            + (f", {len(self.simulados)} simulado(s)" if self.simulados else "")
        ]
        lineas += [f"jira: creado {k}" for k in self.creados]
        lineas += [f"jira: comentado {k}" for k in self.actualizados]
        lineas += [f"jira: falló {f}" for f in self.fallidos]
        lineas += [f"jira: [simulación] {s}" for s in self.simulados]
        return lineas


def huella(c: Clasificacion, ambiente: str) -> str:
    """Primeros 12 hex de sha256(control|recurso|ambiente): identifica el hallazgo."""
    clave = f"{c.control}|{c.recurso or ''}|{ambiente}"
    return hashlib.sha256(clave.encode("utf-8")).hexdigest()[:12]


def etiquetas(c: Clasificacion, ambiente: str) -> list[str]:
    return [ETIQUETA_BASE, f"hallazgo-{huella(c, ambiente)}", c.control.lower()]


def titulo(c: Clasificacion) -> str:
    texto = f"[{c.control}] {c.recurso or 'sin recurso'} ({c.severidad})"
    return texto[:255]  # límite de Jira para summary


# --- Atlassian Document Format ------------------------------------------------


def _texto(valor: Any) -> str:
    texto = " ".join(str(valor).split()) if valor not in (None, "") else ""
    return texto or "—"  # ADF no acepta nodos de texto vacíos


def _parrafo(*partes: tuple[str, bool]) -> dict[str, Any]:
    contenido = []
    for texto, negrita in partes:
        nodo: dict[str, Any] = {"type": "text", "text": _texto(texto) if not negrita else texto}
        if negrita:
            nodo["marks"] = [{"type": "strong"}]
        contenido.append(nodo)
    return {"type": "paragraph", "content": contenido}


def _campo(nombre: str, valor: Any) -> dict[str, Any]:
    return {"type": "listItem", "content": [_parrafo((f"{nombre}: ", True), (valor, False))]}


def _encabezado(texto: str) -> dict[str, Any]:
    return {"type": "heading", "attrs": {"level": 3}, "content": [{"type": "text", "text": texto}]}


def descripcion(c: Clasificacion, decision: Decision, pr: str | None = None) -> dict[str, Any]:
    """Descripción del ticket en ADF (Jira Cloud, API v3)."""
    campos = [
        _campo("Control", f"{c.control} · {c.titulo_control}"),
        _campo("Severidad", c.severidad),
        _campo("Marcos y referencias", ", ".join(c.marcos)),
        _campo("Citas del agente", ", ".join(c.citas)),
        _campo("Recurso", c.recurso),
        _campo("Ambiente", decision.ambiente),
        _campo("Origen", decision.origen),
        _campo("Commit", decision.commit),
    ]
    if pr:
        campos.append(_campo("PR", pr))
    campos.append(_campo("Ejecución del agente", decision.ejecucion_id))
    return {
        "type": "doc",
        "version": 1,
        "content": [
            _parrafo(("Escalado por el agente de cumplimiento: no hay una remediación segura que proponer en un PR.", False)),
            {"type": "bulletList", "content": campos},
            _encabezado("Qué pasa"),
            _parrafo((c.explicacion, False)),
            _encabezado("Riesgo"),
            _parrafo((c.riesgo, False)),
            _encabezado("Remediación sugerida"),
            _parrafo((c.remediacion, False)),
            _encabezado("Mensaje de la compuerta"),
            _parrafo((c.mensaje, False)),
        ],
    }


def _comentario(c: Clasificacion, decision: Decision, pr: str | None) -> dict[str, Any]:
    detalle = f"commit {decision.commit}" + (f", PR {pr}" if pr else "")
    return {
        "type": "doc",
        "version": 1,
        "content": [
            _parrafo(
                (f"El hallazgo se volvió a detectar ({decision.origen}, {decision.fecha}, {detalle}).", False),
            ),
            _parrafo(("Riesgo: ", True), (c.riesgo, False)),
            _parrafo(("Remediación sugerida: ", True), (c.remediacion, False)),
        ],
    }


def campos_ticket(
    c: Clasificacion, decision: Decision, *, proyecto: str, tipo: str, con_prioridad: bool, pr: str | None = None
) -> dict[str, Any]:
    campos: dict[str, Any] = {
        "project": {"key": proyecto},
        "issuetype": {"name": tipo},
        "summary": titulo(c),
        "description": descripcion(c, decision, pr),
        "labels": etiquetas(c, decision.ambiente),
    }
    if con_prioridad and c.severidad in _PRIORIDADES:
        campos["priority"] = {"name": _PRIORIDADES[c.severidad]}
    return campos


# --- Escalamiento ----------------------------------------------------------------


def a_escalar(decision: Decision) -> list[Clasificacion]:
    return [c for c in decision.clasificaciones if c.accion_sugerida == "escalar_jira"]


def _motivo_http(respuesta: httpx.Response) -> str:
    """Estado y mensaje de Jira, sin cabeceras ni nada que pueda traer credenciales."""
    motivo = f"Jira respondió {respuesta.status_code}"
    try:
        cuerpo = respuesta.json()
    except ValueError:
        return motivo
    if isinstance(cuerpo, dict):
        mensajes = [str(m) for m in cuerpo.get("errorMessages") or []]
        mensajes += [f"{k}: {v}" for k, v in (cuerpo.get("errors") or {}).items()]
        if mensajes:
            motivo += ": " + "; ".join(mensajes)[:300]
    return motivo


async def _buscar_abierto(cliente: httpx.AsyncClient, etiqueta: str) -> str | None:
    respuesta = await cliente.get(
        "/rest/api/3/search/jql",
        params={
            "jql": f'labels = "{etiqueta}" AND statusCategory != Done',
            "fields": "key",
            "maxResults": 1,
        },
    )
    if respuesta.status_code != 200:
        raise _ErrorJira(_motivo_http(respuesta))
    issues = (respuesta.json() or {}).get("issues") or []
    return issues[0]["key"] if issues else None


class _ErrorJira(Exception):
    pass


async def escalar_jira(
    decision: Decision, *, simular: bool = False, pr: str | None = None
) -> ResumenJira:
    """Abre o actualiza un ticket por cada clasificación con ``escalar_jira``.

    Con ``simular`` no toca la red: devuelve qué se crearía. Nunca lanza
    excepciones por Jira; todo queda en el ``ResumenJira``.
    """
    resumen = ResumenJira()
    if decision.fallo:
        resumen.omitido = "la decisión es error_agente; no hay clasificaciones que escalar"
        return resumen
    pendientes = a_escalar(decision)
    if not pendientes:
        resumen.omitido = "ninguna clasificación sugiere escalar_jira"
        return resumen

    proyecto = os.environ.get("JIRA_PROYECTO", "")
    tipo = os.environ.get("JIRA_TIPO") or TIPO_POR_DEFECTO
    con_prioridad = os.environ.get("JIRA_PRIORIDAD") == "1"

    if simular:
        for c in pendientes:
            campos = campos_ticket(
                c, decision, proyecto=proyecto or "<JIRA_PROYECTO>", tipo=tipo, con_prioridad=con_prioridad, pr=pr
            )
            prioridad = f" · prioridad {campos['priority']['name']}" if "priority" in campos else ""
            resumen.simulados.append(
                f"{c.violacion}: crear o comentar en {campos['project']['key']} ({tipo}) «{campos['summary']}» "
                f"· etiquetas {', '.join(campos['labels'])}{prioridad}"
            )
        return resumen

    faltan = [v for v in _VARIABLES if not os.environ.get(v)]
    if faltan:
        resumen.omitido = f"faltan variables de entorno: {', '.join(faltan)}"
        return resumen

    vistos: dict[str, str] = {}  # etiqueta → clave, para no duplicar dentro de la misma ejecución
    async with httpx.AsyncClient(
        base_url=os.environ["JIRA_URL"].rstrip("/"),
        auth=(os.environ["JIRA_EMAIL"], os.environ["JIRA_TOKEN"]),
        headers={"Accept": "application/json"},
        timeout=TIEMPO_JIRA,
        transport=_TRANSPORTE,
    ) as cliente:
        for c in pendientes:
            etiqueta = f"hallazgo-{huella(c, decision.ambiente)}"
            try:
                clave = vistos.get(etiqueta) or await _buscar_abierto(cliente, etiqueta)
                if clave:
                    respuesta = await cliente.post(
                        f"/rest/api/3/issue/{clave}/comment", json={"body": _comentario(c, decision, pr)}
                    )
                    if respuesta.status_code not in (200, 201):
                        raise _ErrorJira(_motivo_http(respuesta))
                    resumen.actualizados.append(clave)
                else:
                    campos = campos_ticket(
                        c, decision, proyecto=proyecto, tipo=tipo, con_prioridad=con_prioridad, pr=pr
                    )
                    respuesta = await cliente.post("/rest/api/3/issue", json={"fields": campos})
                    if respuesta.status_code not in (200, 201):
                        raise _ErrorJira(_motivo_http(respuesta))
                    clave = str(respuesta.json()["key"])
                    resumen.creados.append(clave)
                vistos[etiqueta] = clave
            except _ErrorJira as error:
                resumen.fallidos.append(f"{c.violacion} ({c.control}): {error}")
            except httpx.HTTPError as error:
                resumen.fallidos.append(f"{c.violacion} ({c.control}): no se pudo contactar con Jira ({type(error).__name__})")
            except (ValueError, KeyError, TypeError):
                resumen.fallidos.append(f"{c.violacion} ({c.control}): Jira respondió algo inesperado")
    return resumen
