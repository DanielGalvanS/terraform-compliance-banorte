"""Pruebas de registrar_corrida.py. No tocan la red: la API se sustituye.

    python3 -m unittest discover -s scripts/hallazgos
"""

import io
import json
import os
import tempfile
import unittest
import urllib.error
from contextlib import redirect_stderr, redirect_stdout

import registrar_corrida as rc

ENTORNO = {
    "GITHUB_RUN_ID": "123",
    "GITHUB_RUN_ATTEMPT": "2",
    "GITHUB_SERVER_URL": "https://github.com",
    "GITHUB_REPOSITORY": "org/repo",
    "GITHUB_ACTOR": "alguien",
    "GITHUB_SHA": "f" * 40,
    "API_TOKEN": "token-de-prueba",
}
BLOQUEADO = {
    "resultado": "bloqueado",
    "commit": "abc1234",
    "violaciones": [
        {"control": "CO-NET-01", "mensaje": "CO-NET-01: la regla 'google_compute_firewall.ssh' expone el puerto 22."},
        {"control": "CO-NET-01", "mensaje": "CO-NET-01: la regla 'google_compute_firewall.ssh' expone el puerto 3389."},
        {"control": "CO-NET-02", "mensaje": "CO-NET-02: sin comillas, no hay recurso"},
    ],
}
AHORA = "2026-11-30T12:00:00+00:00"


def archivo_con(contenido: str) -> str:
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as archivo:
        archivo.write(contenido)
    return archivo.name


class Cuerpo(unittest.TestCase):
    def test_un_plan_bloqueado(self):
        with redirect_stderr(io.StringIO()):
            cuerpo = rc.a_ejecucion(BLOQUEADO, ENTORNO, "Dev", 47, AHORA)
        self.assertEqual(cuerpo["clave"], "github:123:2:plan")
        self.assertEqual(cuerpo["tipo"], "plan")
        self.assertEqual(cuerpo["resultado"], "bloqueado")
        self.assertEqual(cuerpo["commit"], "abc1234")
        self.assertEqual(cuerpo["pullRequest"], 47)
        # Cuenta todas las violaciones; los recursos no se repiten.
        self.assertEqual(cuerpo["violaciones"], 3)
        self.assertEqual(cuerpo["recursos"], ["google_compute_firewall.ssh"])
        self.assertEqual(cuerpo["url"], "https://github.com/org/repo/actions/runs/123")
        # Un plan no pasa por aprobación humana: la API rechaza aprobadaPor.
        self.assertNotIn("aprobadaPor", cuerpo)

    def test_un_resultado_desconocido_es_error_nunca_conforme(self):
        for veredicto in ({}, {"resultado": "aprobado"}, {"resultado": None}):
            self.assertEqual(rc.a_ejecucion(veredicto, ENTORNO, "Dev", None, AHORA)["resultado"], "error")

    def test_sin_commit_en_el_veredicto_usa_el_del_runner(self):
        cuerpo = rc.a_ejecucion({"resultado": "conforme"}, ENTORNO, "Dev", None, AHORA)
        self.assertEqual(cuerpo["commit"], "f" * 40)
        self.assertIsNone(cuerpo["pullRequest"])


class Principal(unittest.TestCase):
    def correr(self, argumentos, pedir_fn=None, entorno=ENTORNO):
        llamadas = []

        def pedir(url, token, metodo="GET", cuerpo=None, clave=None):
            llamadas.append((url, token, metodo, cuerpo))
            return 201, {}

        salida, errores = io.StringIO(), io.StringIO()
        with redirect_stdout(salida), redirect_stderr(errores):
            codigo = rc.principal(argumentos, pedir_fn or pedir, entorno)
        return codigo, llamadas, salida.getvalue(), errores.getvalue()

    def test_envia_a_ejecuciones_con_el_token(self):
        ruta = archivo_con(json.dumps(BLOQUEADO))
        self.addCleanup(os.unlink, ruta)
        codigo, llamadas, salida, _ = self.correr([ruta, "--api", "https://api.ejemplo/", "--pr", "47"])
        self.assertEqual(codigo, 0)
        url, token, metodo, cuerpo = llamadas[0]
        self.assertEqual(url, "https://api.ejemplo/api/v1/ejecuciones")
        self.assertEqual((token, metodo), ("token-de-prueba", "POST"))
        self.assertEqual(cuerpo["resultado"], "bloqueado")
        self.assertNotIn("token-de-prueba", salida)

    def test_un_veredicto_ilegible_se_registra_como_error(self):
        ruta = archivo_con("esto no es JSON")
        self.addCleanup(os.unlink, ruta)
        codigo, llamadas, _, _ = self.correr([ruta, "--api", "https://api.ejemplo"])
        self.assertEqual(codigo, 0)
        self.assertEqual(llamadas[0][3]["resultado"], "error")

    def test_sin_token_no_llama_a_la_api(self):
        ruta = archivo_con(json.dumps(BLOQUEADO))
        self.addCleanup(os.unlink, ruta)
        codigo, llamadas, _, errores = self.correr([ruta, "--api", "https://api.ejemplo"], entorno={})
        self.assertEqual((codigo, llamadas), (2, []))
        self.assertIn("API_TOKEN", errores)

    def test_un_rechazo_de_la_api_no_muestra_el_token(self):
        def rechaza(url, token, metodo="GET", cuerpo=None, clave=None):
            raise urllib.error.HTTPError(url, 403, "Forbidden", None, None)

        ruta = archivo_con(json.dumps(BLOQUEADO))
        self.addCleanup(os.unlink, ruta)
        codigo, _, salida, errores = self.correr([ruta, "--api", "https://api.ejemplo"], pedir_fn=rechaza)
        self.assertEqual(codigo, 1)
        self.assertIn("403", errores)
        self.assertNotIn("token-de-prueba", salida + errores)

    def test_seco_no_necesita_token(self):
        ruta = archivo_con(json.dumps(BLOQUEADO))
        self.addCleanup(os.unlink, ruta)
        codigo, llamadas, salida, _ = self.correr([ruta, "--api", "https://api.ejemplo", "--seco"], entorno={})
        self.assertEqual((codigo, llamadas), (0, []))
        self.assertEqual(json.loads(salida)["tipo"], "plan")


HUELLA = "a" * 64
APROBADA = [{"state": "approved", "comment": "Plan revisado", "user": {"login": "revisora"}}]
RECHAZADA = [{"state": "rejected", "comment": "Falta el ticket", "user": {"login": "revisor"}}]


class ApplyYDespliegue(unittest.TestCase):
    def cuerpo(self, tipo, resultado, **extra):
        return rc.a_ejecucion_con_aprobacion(tipo, resultado, ENTORNO, "Dev", AHORA, **extra)

    def test_un_apply_aplicado_lleva_huella_y_quien_aprobo(self):
        cuerpo = self.cuerpo("apply", "aplicado", huella=HUELLA, aprobaciones=APROBADA)
        self.assertEqual(cuerpo["clave"], "github:123:2:apply")
        self.assertEqual((cuerpo["tipo"], cuerpo["resultado"]), ("apply", "aplicado"))
        self.assertEqual(cuerpo["huellaPlan"], HUELLA)
        self.assertEqual(cuerpo["aprobadaPor"], "revisora")
        self.assertEqual(cuerpo["comentarioAprobacion"], "Plan revisado")
        self.assertEqual(cuerpo["commit"], "f" * 40)
        self.assertIsNone(cuerpo["pullRequest"])

    def test_aplicado_sin_huella_valida_no_se_registra(self):
        for huella in (None, "", "no-es-una-huella", "A" * 64):
            with self.assertRaises(ValueError):
                self.cuerpo("apply", "aplicado", huella=huella, aprobaciones=APROBADA)

    def test_un_rechazo_en_el_environment_manda_sobre_el_fallo_del_job(self):
        cuerpo = self.cuerpo("apply", "fallido", huella=HUELLA, aprobaciones=RECHAZADA)
        self.assertEqual(cuerpo["resultado"], "rechazado")
        self.assertEqual(cuerpo["aprobadaPor"], "revisor")
        self.assertEqual(cuerpo["comentarioAprobacion"], "Falta el ticket")

    def test_sin_aprobaciones_no_se_atribuye_a_nadie(self):
        cuerpo = self.cuerpo("apply", "bloqueado")
        self.assertIsNone(cuerpo["aprobadaPor"])
        self.assertIsNone(cuerpo["comentarioAprobacion"])
        self.assertIsNone(cuerpo["huellaPlan"])

    def test_un_despliegue_no_lleva_huella(self):
        cuerpo = self.cuerpo("despliegue", "desplegado", huella=HUELLA, aprobaciones=APROBADA)
        self.assertEqual(cuerpo["clave"], "github:123:2:despliegue")
        self.assertIsNone(cuerpo["huellaPlan"])
        self.assertEqual(cuerpo["aprobadaPor"], "revisora")

    def test_un_resultado_que_no_corresponde_al_tipo_se_rechaza(self):
        for tipo, resultado in (("apply", "desplegado"), ("despliegue", "aplicado"), ("apply", "conforme"), ("apply", "")):
            with self.assertRaises(ValueError):
                self.cuerpo(tipo, resultado, huella=HUELLA)


class PrincipalApply(unittest.TestCase):
    def correr(self, argumentos, entorno=ENTORNO):
        llamadas = []

        def pedir(url, token, metodo="GET", cuerpo=None, clave=None):
            llamadas.append((url, metodo, cuerpo))
            return 201, {}

        salida, errores = io.StringIO(), io.StringIO()
        with redirect_stdout(salida), redirect_stderr(errores):
            codigo = rc.principal(["--api", "https://api.ejemplo", *argumentos], pedir, entorno)
        return codigo, llamadas, errores.getvalue()

    def test_registra_un_apply_con_las_aprobaciones_de_github(self):
        ruta = archivo_con(json.dumps(APROBADA))
        self.addCleanup(os.unlink, ruta)
        codigo, llamadas, _ = self.correr(
            ["--tipo", "apply", "--resultado", "aplicado", "--huella", HUELLA, "--aprobaciones", ruta]
        )
        self.assertEqual(codigo, 0)
        url, metodo, cuerpo = llamadas[0]
        self.assertEqual((url, metodo), ("https://api.ejemplo/api/v1/ejecuciones", "POST"))
        self.assertEqual((cuerpo["resultado"], cuerpo["aprobadaPor"]), ("aplicado", "revisora"))

    def test_un_archivo_de_aprobaciones_ilegible_no_impide_registrar(self):
        ruta = archivo_con("esto no es JSON")
        self.addCleanup(os.unlink, ruta)
        codigo, llamadas, _ = self.correr(["--tipo", "despliegue", "--resultado", "desplegado", "--aprobaciones", ruta])
        self.assertEqual(codigo, 0)
        self.assertIsNone(llamadas[0][2]["aprobadaPor"])

    def test_aplicado_sin_huella_no_llama_a_la_api(self):
        codigo, llamadas, errores = self.correr(["--tipo", "apply", "--resultado", "aplicado"])
        self.assertEqual((codigo, llamadas), (2, []))
        self.assertIn("huella", errores)


if __name__ == "__main__":
    unittest.main()
