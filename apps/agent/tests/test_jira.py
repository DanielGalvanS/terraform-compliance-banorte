"""Escalamiento a Jira (RF-07). Ninguna prueba toca la red: Jira es un MockTransport."""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging

import httpx
import pytest

from agente import acciones, jira
from agente.cli import main
from agente.esquemas import Clasificacion, Decision

from conftest import DATOS, FIXTURES, ModeloFalso, clasificacion

TOKEN = "token-secreto-de-prueba-123"


def _clasificacion(violacion: str, accion: str, **cambios) -> Clasificacion:
    base = dict(
        violacion=violacion,
        control="CO-SEC-01",
        titulo_control="Secretos fuera del código",
        severidad="Crítica",
        marcos=["CIS GCP 1.1", "ISO 27001 A.8.24"],
        recurso="google_sql_user.app",
        mensaje="El usuario de base de datos tiene la contraseña en el plan.",
        prioridad=1,
        explicacion="La contraseña quedó en texto plano.",
        riesgo="Cualquiera con el estado puede entrar a la base.",
        remediacion="Rotar la contraseña y leerla de Secret Manager.",
        accion_sugerida=accion,
        confianza=90,
        citas=["CO-SEC-01"],
    )
    base.update(cambios)
    return Clasificacion(**base)


def _decision(*clasificaciones: Clasificacion) -> Decision:
    return Decision(
        ejecucion_id="ej-1",
        fecha="2026-11-29T00:00:00Z",
        origen="Plan",
        ambiente="Dev",
        commit="abc1234",
        resultado_compuerta="bloqueado",
        motivo_compuerta="violaciones",
        estado="analizado",
        resumen="Resumen.",
        clasificaciones=list(clasificaciones),
        version_prompt="1",
        hash_entradas="sha256:x",
    )


@pytest.fixture
def entorno(monkeypatch):
    monkeypatch.setenv("JIRA_URL", "https://equipo.atlassian.net/")
    monkeypatch.setenv("JIRA_EMAIL", "bot@ejemplo.com")
    monkeypatch.setenv("JIRA_TOKEN", TOKEN)
    monkeypatch.setenv("JIRA_PROYECTO", "CO")
    monkeypatch.delenv("JIRA_TIPO", raising=False)
    monkeypatch.delenv("JIRA_PRIORIDAD", raising=False)


@pytest.fixture
def servidor(monkeypatch):
    """Jira simulado. ``existentes`` = etiqueta → clave de un ticket abierto."""
    control = {"existentes": {}, "peticiones": [], "estado_crear": 201, "siguiente": 1}

    def manejar(peticion: httpx.Request) -> httpx.Response:
        control["peticiones"].append(peticion)
        ruta = peticion.url.path
        if peticion.method == "GET" and ruta == "/rest/api/3/search/jql":
            jql = peticion.url.params["jql"]
            issues = [{"key": k} for e, k in control["existentes"].items() if f'labels = "{e}"' in jql]
            return httpx.Response(200, json={"issues": issues})
        if peticion.method == "POST" and ruta == "/rest/api/3/issue":
            if control["estado_crear"] != 201:
                return httpx.Response(
                    control["estado_crear"],
                    json={"errorMessages": [], "errors": {"priority": "Field 'priority' cannot be set."}},
                )
            clave = f"CO-{control['siguiente']}"
            control["siguiente"] += 1
            return httpx.Response(201, json={"id": "100", "key": clave})
        if peticion.method == "POST" and ruta.endswith("/comment"):
            return httpx.Response(201, json={"id": "200"})
        return httpx.Response(404)

    monkeypatch.setattr(jira, "_TRANSPORTE", httpx.MockTransport(manejar))
    return control


def _correr(decision, **kw):
    return asyncio.run(acciones.escalar_jira(decision, **kw))


def _etiqueta(control="CO-SEC-01", recurso="google_sql_user.app", ambiente="Dev"):
    return "hallazgo-" + hashlib.sha256(f"{control}|{recurso}|{ambiente}".encode()).hexdigest()[:12]


def test_crea_el_ticket_con_los_campos_y_etiquetas(entorno, servidor):
    resumen = _correr(_decision(_clasificacion("V01", "escalar_jira")))

    assert resumen.creados == ["CO-1"] and not resumen.fallidos
    busqueda, crear = servidor["peticiones"]
    assert busqueda.url.params["jql"] == f'labels = "{_etiqueta()}" AND statusCategory != Done'
    assert crear.url.host == "equipo.atlassian.net"
    assert crear.headers["authorization"].startswith("Basic ")
    campos = json.loads(crear.content)["fields"]
    assert campos["project"] == {"key": "CO"}
    assert campos["issuetype"] == {"name": "Task"}
    assert campos["summary"] == "[CO-SEC-01] google_sql_user.app (Crítica)"
    assert campos["labels"] == ["compliance-ops", _etiqueta(), "co-sec-01"]
    assert "priority" not in campos  # solo con JIRA_PRIORIDAD=1
    assert campos["description"]["type"] == "doc"
    texto = json.dumps(campos["description"], ensure_ascii=False)
    for esperado in ("CO-SEC-01", "CIS GCP 1.1", "Crítica", "google_sql_user.app", "Dev", "Plan", "abc1234",
                     "La contraseña quedó en texto plano.", "Cualquiera con el estado", "Rotar la contraseña"):
        assert esperado in texto


def test_prioridad_y_tipo_configurables(entorno, servidor, monkeypatch):
    monkeypatch.setenv("JIRA_PRIORIDAD", "1")
    monkeypatch.setenv("JIRA_TIPO", "Bug")
    _correr(_decision(_clasificacion("V01", "escalar_jira", severidad="Media")))
    campos = json.loads(servidor["peticiones"][-1].content)["fields"]
    assert campos["priority"] == {"name": "Medium"}
    assert campos["issuetype"] == {"name": "Bug"}


def test_si_ya_hay_ticket_abierto_comenta(entorno, servidor):
    servidor["existentes"][_etiqueta()] = "CO-7"
    resumen = _correr(_decision(_clasificacion("V01", "escalar_jira")))

    assert resumen.actualizados == ["CO-7"] and resumen.creados == []
    comentario = servidor["peticiones"][-1]
    assert comentario.url.path == "/rest/api/3/issue/CO-7/comment"
    assert json.loads(comentario.content)["body"]["type"] == "doc"


def test_el_mismo_hallazgo_dos_veces_no_duplica(entorno, servidor):
    resumen = _correr(_decision(_clasificacion("V01", "escalar_jira"), _clasificacion("V02", "escalar_jira")))
    assert resumen.creados == ["CO-1"] and resumen.actualizados == ["CO-1"]


def test_solo_se_escalan_las_que_lo_sugieren(entorno, servidor):
    decision = _decision(
        _clasificacion("V01", "proponer_pr", control="CO-NET-01", recurso="google_compute_firewall.abierto"),
        _clasificacion("V02", "escalar_jira"),
        _clasificacion("V03", "ninguna", control="CO-LOG-01", recurso="google_storage_bucket.logs"),
    )
    resumen = _correr(decision)

    creados = [p for p in servidor["peticiones"] if p.method == "POST"]
    assert len(creados) == 1 and resumen.creados == ["CO-1"]
    assert json.loads(creados[0].content)["fields"]["summary"].startswith("[CO-SEC-01]")


def test_sin_configuracion_se_omite(servidor, monkeypatch):
    for v in ("JIRA_URL", "JIRA_EMAIL", "JIRA_TOKEN", "JIRA_PROYECTO"):
        monkeypatch.delenv(v, raising=False)
    resumen = _correr(_decision(_clasificacion("V01", "escalar_jira")))

    assert resumen.omitido and "JIRA_TOKEN" in resumen.omitido
    assert servidor["peticiones"] == []


def test_un_400_queda_como_fallo_sin_excepcion(entorno, servidor):
    servidor["estado_crear"] = 400
    resumen = _correr(_decision(_clasificacion("V01", "escalar_jira")))

    assert resumen.creados == []
    assert len(resumen.fallidos) == 1 and "400" in resumen.fallidos[0] and "priority" in resumen.fallidos[0]


def test_jira_caido_queda_como_fallo(entorno, monkeypatch):
    def caido(peticion):
        raise httpx.ConnectError("sin red", request=peticion)

    monkeypatch.setattr(jira, "_TRANSPORTE", httpx.MockTransport(caido))
    resumen = _correr(_decision(_clasificacion("V01", "escalar_jira")))
    assert resumen.fallidos and "no se pudo contactar" in resumen.fallidos[0]


def test_simular_no_toca_la_red(servidor, monkeypatch):
    for v in ("JIRA_URL", "JIRA_EMAIL", "JIRA_TOKEN"):
        monkeypatch.delenv(v, raising=False)
    resumen = _correr(_decision(_clasificacion("V01", "escalar_jira")), simular=True)

    assert servidor["peticiones"] == []
    assert len(resumen.simulados) == 1 and _etiqueta() in resumen.simulados[0]


def test_el_token_nunca_sale(entorno, servidor, capsys, caplog, tmp_path):
    caplog.set_level(logging.DEBUG)
    servidor["estado_crear"] = 400
    resumen = _correr(_decision(_clasificacion("V01", "escalar_jira")))
    codigo = main([
        "analizar",
        "--veredicto", str(DATOS / "veredicto_conforme.json"),
        "--salida", str(tmp_path / "decision.json"),
        "--escalar-jira",
    ])

    salida = capsys.readouterr()
    todo = json.dumps(resumen.__dict__) + "\n".join(resumen.lineas()) + salida.out + salida.err + caplog.text
    assert codigo == 0
    assert TOKEN not in todo


def test_cli_escala_tras_validar_y_no_cambia_el_codigo(entorno, servidor, tmp_path, monkeypatch, capsys):
    import agente.cli as cli

    servidor["estado_crear"] = 500
    original = cli.analizar
    escalar = lambda ids: {  # noqa: E731
        "resumen": "r",
        "clasificaciones": [clasificacion(i, accion_sugerida="escalar_jira") for i in ids],
    }
    monkeypatch.setattr(cli, "analizar", lambda *a, **k: original(*a, **k, modelo=ModeloFalso(final=escalar, peticiones=[])))
    codigo = main([
        "analizar",
        "--veredicto", str(DATOS / "veredicto_violaciones.json"),
        "--plan", str(FIXTURES / "plan_violaciones.json"),
        "--salida", str(tmp_path / "decision.json"),
        "--escalar-jira",
    ])

    assert codigo == 0  # Jira falló, pero no es la compuerta
    assert any(p.url.path == "/rest/api/3/issue" for p in servidor["peticiones"])
    assert "jira:" in capsys.readouterr().err


def test_cli_simular_jira(servidor, tmp_path, monkeypatch, capsys):
    import agente.cli as cli

    original = cli.analizar
    escalar = lambda ids: {  # noqa: E731
        "resumen": "r",
        "clasificaciones": [clasificacion(i, accion_sugerida="escalar_jira") for i in ids],
    }
    monkeypatch.setattr(cli, "analizar", lambda *a, **k: original(*a, **k, modelo=ModeloFalso(final=escalar, peticiones=[])))
    codigo = main([
        "analizar",
        "--veredicto", str(DATOS / "veredicto_violaciones.json"),
        "--plan", str(FIXTURES / "plan_violaciones.json"),
        "--salida", str(tmp_path / "decision.json"),
        "--simular-jira",
    ])

    assert codigo == 0
    assert servidor["peticiones"] == []
    assert "[simulación]" in capsys.readouterr().err


def test_un_error_del_agente_no_escala(entorno, servidor):
    decision = _decision(_clasificacion("V01", "escalar_jira")).model_copy(update={"estado": "error_agente"})
    resumen = _correr(decision)
    assert resumen.omitido and servidor["peticiones"] == []
