"""Pruebas de cargar_veredicto.py. No tocan la red: la API se sustituye.

    python3 -m unittest discover -s scripts/hallazgos
"""

import io
import json
import os
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from unittest import mock

import cargar_veredicto as cv

VEREDICTO = {
    "resultado": "bloqueado",
    "commit": "abc1234",
    "violaciones": [
        {
            "control": "CO-NET-01",
            "mensaje": "CO-NET-01: la regla 'google_compute_firewall.allow_ssh' expone el puerto 22 a 0.0.0.0/0.",
        },
        {
            "control": "CO-DB-01",
            "mensaje": "CO-DB-01: la instancia 'google_sql_database_instance.publica' tiene IP pública.",
        },
        {"control": "CO-XX-99", "mensaje": "CO-XX-99: el recurso 'otro.recurso' no está en el catálogo."},
        {"control": "CO-NET-02", "mensaje": "CO-NET-02: sin comillas, no hay recurso"},
    ],
}
CATALOGO = {
    "controles": [
        {"codigo": "CO-NET-01", "titulo": "Administración remota expuesta a internet", "severidad": "Crítica"},
        {"codigo": "CO-DB-01", "titulo": "Base de datos con IP pública", "severidad": "Alta"},
    ]
}


class Lectura(unittest.TestCase):
    def test_saca_el_recurso_del_mensaje_y_omite_los_que_no_tienen(self):
        with redirect_stderr(io.StringIO()):
            violaciones = cv.leer_violaciones(VEREDICTO)
        self.assertEqual(
            [(v.control, v.recurso) for v in violaciones],
            [
                ("CO-NET-01", "google_compute_firewall.allow_ssh"),
                ("CO-DB-01", "google_sql_database_instance.publica"),
                ("CO-XX-99", "otro.recurso"),
            ],
        )

    def test_la_clave_es_estable_y_distingue_violaciones(self):
        a, b = cv.leer_violaciones({"violaciones": VEREDICTO["violaciones"][:2]})
        self.assertEqual(cv.clave_idempotencia("pr-1|c", a), cv.clave_idempotencia("pr-1|c", a))
        self.assertNotEqual(cv.clave_idempotencia("pr-1|c", a), cv.clave_idempotencia("pr-1|c", b))
        self.assertNotEqual(cv.clave_idempotencia("pr-1|c", a), cv.clave_idempotencia("pr-2|c", a))

    def test_titulo_y_severidad_salen_del_catalogo(self):
        catalogo = {c["codigo"]: c for c in CATALOGO["controles"]}
        v = cv.leer_violaciones({"violaciones": VEREDICTO["violaciones"][:1]})[0]
        self.assertEqual(
            cv.a_hallazgo(v, catalogo, "Dev"),
            {
                "control": "CO-NET-01",
                "titulo": "Administración remota expuesta a internet",
                "recurso": "google_compute_firewall.allow_ssh",
                "severidad": "Crítica",
                "ambiente": "Dev",
                "origen": "Plan",
                "mensaje": VEREDICTO["violaciones"][0]["mensaje"],
            },
        )


class Registro(unittest.TestCase):
    def correr(self, veredicto, argv_extra, entorno, pedir_fn):
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as archivo:
            json.dump(veredicto, archivo)
        salida, errores = io.StringIO(), io.StringIO()
        try:
            with mock.patch.dict(os.environ, entorno, clear=True), redirect_stdout(salida), redirect_stderr(errores):
                codigo = cv.principal([archivo.name, "--api", "https://api.example/", *argv_extra], pedir_fn=pedir_fn)
        finally:
            os.unlink(archivo.name)
        return codigo, salida.getvalue(), errores.getvalue()

    def test_registra_solo_lo_que_esta_en_el_catalogo_con_su_clave(self):
        llamadas = []

        def pedir_fn(url, token, metodo="GET", cuerpo=None, clave=None):
            llamadas.append((metodo, url, cuerpo, clave, token))
            return (200, CATALOGO) if metodo == "GET" else (201, {})

        codigo, salida, _ = self.correr(VEREDICTO, ["--pr", "47"], {"API_TOKEN": "tkn"}, pedir_fn)
        self.assertEqual(codigo, 0)
        posts = [l for l in llamadas if l[0] == "POST"]
        self.assertEqual([p[2]["control"] for p in posts], ["CO-NET-01", "CO-DB-01"])
        self.assertTrue(all(p[1] == "https://api.example/api/v1/hallazgos" for p in posts))
        self.assertTrue(all(p[3].startswith("veredicto-") for p in posts))
        self.assertTrue(all(l[4] == "tkn" for l in llamadas))
        self.assertIn("2 nuevos, 0 ya existían", salida)

    def test_un_reintento_cuenta_como_existente(self):
        def pedir_fn(url, token, metodo="GET", cuerpo=None, clave=None):
            return (200, CATALOGO)

        _, salida, _ = self.correr(VEREDICTO, [], {"API_TOKEN": "tkn"}, pedir_fn)
        self.assertIn("0 nuevos, 2 ya existían", salida)

    def test_en_seco_no_llama_a_la_api_ni_pide_token(self):
        pedir_fn = mock.Mock()
        codigo, salida, _ = self.correr(VEREDICTO, ["--seco"], {}, pedir_fn)
        self.assertEqual(codigo, 0)
        pedir_fn.assert_not_called()
        self.assertIn("3 violaciones", salida)

    def test_sin_token_no_registra(self):
        pedir_fn = mock.Mock()
        codigo, _, errores = self.correr(VEREDICTO, [], {}, pedir_fn)
        self.assertEqual(codigo, 2)
        self.assertIn("API_TOKEN", errores)
        pedir_fn.assert_not_called()

    def test_un_veredicto_conforme_no_registra_nada(self):
        pedir_fn = mock.Mock()
        codigo, salida, _ = self.correr({"resultado": "conforme", "violaciones": []}, [], {"API_TOKEN": "t"}, pedir_fn)
        self.assertEqual(codigo, 0)
        self.assertIn("conforme", salida)
        pedir_fn.assert_not_called()


class SinDuplicarEntreCommits(unittest.TestCase):
    """Un PR bloqueado se evalúa en cada commit: el hallazgo es el mismo."""

    def claves(self, commit, pr="35"):
        veredicto = {
            "resultado": "bloqueado",
            "commit": commit,
            "violaciones": [
                {"control": "CO-NET-01", "mensaje": "CO-NET-01: la regla 'google_compute_firewall.ssh' expone el puerto 22."}
            ],
        }
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as archivo:
            json.dump(veredicto, archivo)
        self.addCleanup(os.unlink, archivo.name)
        claves = []

        def pedir(url, token, metodo="GET", cuerpo=None, clave=None):
            if metodo == "GET":
                return 200, {"controles": [{"codigo": "CO-NET-01", "titulo": "SSH", "severidad": "Crítica"}]}
            claves.append(clave)
            return 201, {}

        argumentos = [archivo.name, "--api", "https://api.ejemplo"] + (["--pr", pr] if pr else [])
        with mock.patch.dict(os.environ, {"API_TOKEN": "t"}), redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            self.assertEqual(cv.principal(argumentos, pedir), 0)
        return claves

    def test_mismo_pr_con_otro_commit_da_la_misma_clave(self):
        self.assertEqual(self.claves("aaa1111"), self.claves("bbb2222"))

    def test_otro_pr_da_otra_clave(self):
        self.assertNotEqual(self.claves("aaa1111", pr="35"), self.claves("aaa1111", pr="36"))

    def test_sin_pr_el_commit_distingue(self):
        self.assertNotEqual(self.claves("aaa1111", pr=None), self.claves("bbb2222", pr=None))


if __name__ == "__main__":
    unittest.main()
