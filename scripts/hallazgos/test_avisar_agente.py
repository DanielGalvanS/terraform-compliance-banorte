"""Pruebas de avisar_agente.py. No tocan la red: el envío se sustituye.

    python3 -m unittest discover -s scripts/hallazgos
"""

import io
import json
import os
import tempfile
import unittest
import urllib.error
from contextlib import redirect_stdout

import avisar_agente as aa

ENTORNO = {
    "SLACK_WEBHOOK": "https://hooks.slack.invalid/services/SECRETO",
    "URL_PR": "https://github.com/org/repo/pull/35",
    "TITULO_PR": "test: SSH abierto",
    "URL_EJECUCION": "https://github.com/org/repo/actions/runs/1",
}


def clasificacion(n, prioridad=1, accion="proponer_pr", recurso="google_compute_firewall.ssh"):
    return {
        "violacion": f"V{n:02d}",
        "control": "CO-NET-01",
        "recurso": recurso,
        "severidad": "Crítica",
        "prioridad": prioridad,
        "accion_sugerida": accion,
    }


ANALIZADO = {
    "estado": "analizado",
    "ambiente": "Dev",
    "resumen": "Cuatro reglas exponen SSH.",
    "clasificaciones": [clasificacion(2, 2, "escalar_jira"), clasificacion(1)],
}


def archivo_con(contenido: str) -> str:
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as archivo:
        archivo.write(contenido)
    return archivo.name


def texto_de(payload: dict) -> str:
    return json.dumps(payload, ensure_ascii=False)


class Construir(unittest.TestCase):
    def test_un_analisis_lista_por_prioridad(self):
        payload = aa.construir(ANALIZADO, ENTORNO)
        self.assertIn("2 violación(es) explicadas, 1 con prioridad 1", payload["text"])
        lista = payload["blocks"][2]["text"]["text"].splitlines()
        self.assertIn("*P1*", lista[0])
        self.assertIn("escalar a Jira", lista[1])
        self.assertIn("https://github.com/org/repo/pull/35", texto_de(payload))

    def test_neutraliza_menciones_y_enlaces_del_modelo(self):
        decision = {
            **ANALIZADO,
            "resumen": "Avisa a <!channel> y a <@U123> <https://malo.example|aquí> & listo",
            "clasificaciones": [clasificacion(1, recurso="x<!here>y")],
        }
        texto = texto_de(aa.construir(decision, ENTORNO))
        self.assertNotIn("<!channel>", texto)
        self.assertNotIn("<@U123>", texto)
        self.assertNotIn("<!here>", texto)
        self.assertNotIn("<https://malo.example", texto)
        self.assertIn("&lt;!channel&gt;", texto)

    def test_recorta_listas_largas(self):
        decision = {**ANALIZADO, "clasificaciones": [clasificacion(i) for i in range(1, 13)]}
        lista = aa.construir(decision, ENTORNO)["blocks"][2]["text"]["text"].splitlines()
        self.assertEqual(len(lista), aa.MAXIMO_CLASIFICACIONES + 1)
        self.assertIn("4 más", lista[-1])

    def test_si_el_agente_fallo_lo_dice_y_no_lista_nada(self):
        payload = aa.construir({"estado": "error_agente", "error": "cuota agotada (429)"}, ENTORNO)
        self.assertIn("sigue bloqueado", payload["text"])
        self.assertEqual(len(payload["blocks"]), 3)
        self.assertIn("429", texto_de(payload))

    def test_sin_analisis_no_hay_aviso(self):
        for estado in ("sin_violaciones", "sin_analisis", None):
            self.assertIsNone(aa.construir({"estado": estado}, ENTORNO))

    def test_un_enlace_que_no_es_https_no_se_incluye(self):
        payload = aa.construir(ANALIZADO, {**ENTORNO, "URL_PR": "javascript:alert(1)"})
        self.assertNotIn("javascript", texto_de(payload))


class Principal(unittest.TestCase):
    def correr(self, decision, entorno=ENTORNO, enviar_fn=None, extra=()):
        ruta = archivo_con(decision if isinstance(decision, str) else json.dumps(decision))
        self.addCleanup(os.unlink, ruta)
        enviados = []

        def enviar(webhook, payload):
            enviados.append((webhook, payload))

        salida = io.StringIO()
        with redirect_stdout(salida):
            codigo = aa.principal([ruta, *extra], enviar_fn or enviar, entorno)
        return codigo, enviados, salida.getvalue()

    def test_envia_al_webhook_sin_imprimirlo(self):
        codigo, enviados, salida = self.correr(ANALIZADO)
        self.assertEqual(codigo, 0)
        self.assertEqual(enviados[0][0], ENTORNO["SLACK_WEBHOOK"])
        self.assertNotIn("SECRETO", salida)

    def test_sin_webhook_avisa_y_no_falla(self):
        codigo, enviados, salida = self.correr(ANALIZADO, entorno={})
        self.assertEqual((codigo, enviados), (0, []))
        self.assertIn("::warning", salida)

    def test_slack_caido_no_falla_ni_muestra_el_webhook(self):
        def caido(webhook, payload):
            raise urllib.error.HTTPError(webhook, 500, "Server Error", None, None)

        codigo, _, salida = self.correr(ANALIZADO, enviar_fn=caido)
        self.assertEqual(codigo, 0)
        self.assertIn("500", salida)
        self.assertNotIn("SECRETO", salida)

    def test_una_decision_ilegible_no_falla(self):
        codigo, enviados, salida = self.correr("esto no es JSON")
        self.assertEqual((codigo, enviados), (0, []))
        self.assertIn("::warning", salida)

    def test_seco_no_envia(self):
        codigo, enviados, salida = self.correr(ANALIZADO, entorno={}, extra=("--seco",))
        self.assertEqual((codigo, enviados), (0, []))
        self.assertIn("blocks", salida)


if __name__ == "__main__":
    unittest.main()
