"""Pruebas de cargar_inventario.py. No tocan la red: la API se sustituye.

    python3 -m unittest discover -s scripts/hallazgos
"""

import io
import json
import os
import tempfile
import unittest
import urllib.error
from contextlib import redirect_stderr, redirect_stdout

import cargar_inventario as ci

# Valores con forma de secreto, para comprobar que el script no los copia. Se
# arman por partes: escritos de corrido, el escáner de secretos del repositorio
# (gitleaks) los toma por una llave real y pone en rojo el pull request.
MARCA_LLAVE = "-----BEGIN " + "PRIVATE KEY-----"
LLAVE_API = "AIza" + "SyNoDeberiaSalir"
SECRETOS = (MARCA_LLAVE, LLAVE_API, "10.10.1.7", "persona@ejemplo.com", "s3cr3to")

ESTADO = {
    "format_version": "1.0",
    "terraform_version": "1.16.4",
    "values": {
        "root_module": {
            "resources": [
                {
                    "address": "google_identity_platform_config.este",
                    "mode": "managed",
                    "type": "google_identity_platform_config",
                    "name": "este",
                    "provider_name": "registry.terraform.io/hashicorp/google",
                    "values": {"name": "projects/123/config", "client": [{"api_key": LLAVE_API}]},
                    "sensitive_values": {"client": [{"api_key": True}]},
                },
                {
                    "address": "data.google_project.este",
                    "mode": "data",
                    "type": "google_project",
                    "name": "este",
                    "provider_name": "registry.terraform.io/hashicorp/google",
                    "values": {"name": "proyecto", "number": "123"},
                },
            ],
            "child_modules": [
                {
                    "address": "module.compute",
                    "resources": [
                        {
                            "address": 'module.compute.google_compute_instance.estas["vm-mdc-dev-01"]',
                            "mode": "managed",
                            "type": "google_compute_instance",
                            "name": "estas",
                            "index": "vm-mdc-dev-01",
                            "provider_name": "registry.terraform.io/hashicorp/google",
                            "values": {
                                "name": "vm-mdc-dev-01",
                                "zone": "us-central1-a",
                                "labels": {"duenio": "plataforma", "ambiente": "dev"},
                                "network_interface": [{"network_ip": "10.10.1.7"}],
                                "metadata": {"ssh-keys": "persona@ejemplo.com:ssh-rsa AAAA"},
                            },
                            "sensitive_values": {},
                        }
                    ],
                },
                {
                    "address": "module.sql",
                    "resources": [
                        {
                            "address": "module.sql.google_sql_database_instance.esta",
                            "mode": "managed",
                            "type": "google_sql_database_instance",
                            "name": "esta",
                            "provider_name": "registry.terraform.io/hashicorp/google",
                            "values": {
                                "name": "sql-mdc-dev-01",
                                "region": "us-central1",
                                "root_password": "s3cr3to",
                                "server_ca_cert": [{"cert": MARCA_LLAVE}],
                                "settings": [{"user_labels": {"duenio": "plataforma"}}],
                            },
                            "sensitive_values": {"root_password": True},
                        }
                    ],
                },
                {
                    "address": "module.secretos",
                    "resources": [
                        {
                            "address": 'module.secretos.google_secret_manager_secret.estos["contrasena-sql"]',
                            "mode": "managed",
                            "type": "google_secret_manager_secret",
                            "name": "estos",
                            "index": "contrasena-sql",
                            "provider_name": "registry.terraform.io/hashicorp/google",
                            "values": {
                                "name": "projects/123/secrets/contrasena-sql",
                                "secret_id": "contrasena-sql",
                                "labels": {"duenio": "plataforma"},
                            },
                        },
                        {
                            "address": 'module.secretos.google_secret_manager_secret_iam_binding.lectores["contrasena-sql"]',
                            "mode": "managed",
                            "type": "google_secret_manager_secret_iam_binding",
                            "name": "lectores",
                            "index": "contrasena-sql",
                            "provider_name": "registry.terraform.io/hashicorp/google",
                            "values": {"members": ["user:persona@ejemplo.com"], "role": "roles/x"},
                        },
                    ],
                },
            ],
        }
    },
}

MAIN_TF = """
module "compute" {
  source = "../../modules/compute"
  zona   = var.zona
}

module "secretos" {
  source = "../../modules/secrets"

  secretos = {
    contrasena-sql = { lectores = [] }
  }
}
"""

ENTORNO = {
    "GITHUB_RUN_ID": "123",
    "GITHUB_SERVER_URL": "https://github.com",
    "GITHUB_REPOSITORY": "org/repo",
    "GITHUB_SHA": "f" * 40,
    "API_TOKEN": "token-de-prueba",
}


def archivo_con(contenido: str, sufijo: str = ".json") -> str:
    with tempfile.NamedTemporaryFile("w", suffix=sufijo, delete=False, encoding="utf-8") as archivo:
        archivo.write(contenido)
    return archivo.name


class Recursos(unittest.TestCase):
    def setUp(self):
        self.recursos = ci.leer_recursos(ESTADO, {"compute": "compute", "secretos": "secrets"})
        self.por_nombre = {r["nombre"]: r for r in self.recursos}

    def test_solo_recursos_administrados_y_en_orden(self):
        self.assertEqual(len(self.recursos), 5)
        self.assertNotIn("data.google_project.este", [r["direccion"] for r in self.recursos])
        self.assertEqual([r["direccion"] for r in self.recursos], sorted(r["direccion"] for r in self.recursos))

    def test_cada_recurso_lleva_solo_la_lista_de_permitidos(self):
        for recurso in self.recursos:
            self.assertEqual(
                sorted(recurso), ["direccion", "etiquetas", "modulo", "nombre", "proveedor", "tipo", "ubicacion"]
            )

    def test_ningun_valor_del_estado_fuera_de_la_lista_sale(self):
        texto = json.dumps(self.recursos, ensure_ascii=False)
        for secreto in SECRETOS:
            self.assertNotIn(secreto, texto)

    def test_nombre_ubicacion_y_etiquetas(self):
        vm = self.por_nombre["vm-mdc-dev-01"]
        self.assertEqual(vm["ubicacion"], "us-central1-a")
        self.assertEqual(vm["etiquetas"], {"ambiente": "dev", "duenio": "plataforma"})
        self.assertEqual(vm["proveedor"], "google")
        # Cloud SQL guarda sus etiquetas en settings.user_labels.
        self.assertEqual(self.por_nombre["sql-mdc-dev-01"]["etiquetas"], {"duenio": "plataforma"})
        # El secreto se llama por su secret_id, no por la ruta con el número del proyecto.
        self.assertIn("contrasena-sql", self.por_nombre)
        # Sin nombre propio, el de Terraform con su índice.
        self.assertIn("lectores[contrasena-sql]", self.por_nombre)

    def test_el_modulo_es_la_carpeta_aprobada(self):
        self.assertEqual(self.por_nombre["contrasena-sql"]["modulo"], "secrets")
        self.assertEqual(self.por_nombre["vm-mdc-dev-01"]["modulo"], "compute")
        # Sin traducción conocida, el nombre con que lo llama el ambiente.
        self.assertEqual(self.por_nombre["sql-mdc-dev-01"]["modulo"], "sql")
        self.assertEqual(self.por_nombre["config"]["modulo"], ci.RAIZ)

    def test_etiquetas_marcadas_como_sensibles_no_salen(self):
        estado = json.loads(json.dumps(ESTADO))
        vm = estado["values"]["root_module"]["child_modules"][0]["resources"][0]
        vm["sensitive_values"] = {"labels": True}
        recursos = ci.leer_recursos(estado, {})
        self.assertEqual({r["nombre"]: r for r in recursos}["vm-mdc-dev-01"]["etiquetas"], {})

    def test_algo_que_no_es_un_estado_se_rechaza(self):
        for entrada in ({}, {"values": {}}, {"resource_changes": []}):
            with self.assertRaises(ValueError):
                ci.leer_recursos(entrada, {})


class Modulos(unittest.TestCase):
    def test_lee_la_carpeta_de_cada_modulo(self):
        ruta = archivo_con(MAIN_TF, ".tf")
        self.addCleanup(os.unlink, ruta)
        self.assertEqual(ci.carpetas_de_modulos(ruta), {"compute": "compute", "secretos": "secrets"})

    def test_sin_archivo_no_falla(self):
        self.assertEqual(ci.carpetas_de_modulos(None), {})
        self.assertEqual(ci.carpetas_de_modulos("/no/existe/main.tf"), {})


class Principal(unittest.TestCase):
    def correr(self, contenido, argumentos=(), pedir_fn=None, entorno=ENTORNO):
        ruta = archivo_con(contenido if isinstance(contenido, str) else json.dumps(contenido))
        self.addCleanup(os.unlink, ruta)
        llamadas = []

        def pedir(url, token, metodo="GET", cuerpo=None, clave=None):
            llamadas.append((url, token, metodo, cuerpo))
            return 200, {}

        salida, errores = io.StringIO(), io.StringIO()
        with redirect_stdout(salida), redirect_stderr(errores):
            codigo = ci.principal([ruta, "--api", "https://api.ejemplo/", *argumentos], pedir_fn or pedir, entorno)
        return codigo, llamadas, salida.getvalue(), errores.getvalue()

    def test_reemplaza_la_foto_del_ambiente(self):
        codigo, llamadas, salida, _ = self.correr(ESTADO, ("--origen", "drift"))
        self.assertEqual(codigo, 0)
        url, token, metodo, cuerpo = llamadas[0]
        self.assertEqual(url, "https://api.ejemplo/api/v1/inventario/Dev")
        self.assertEqual((token, metodo), ("token-de-prueba", "PUT"))
        self.assertEqual(cuerpo["origen"], "drift")
        self.assertEqual(cuerpo["commit"], "f" * 40)
        self.assertEqual(cuerpo["url"], "https://github.com/org/repo/actions/runs/123")
        self.assertEqual(len(cuerpo["recursos"]), 5)
        self.assertNotIn("token-de-prueba", salida)
        for secreto in SECRETOS:
            self.assertNotIn(secreto, json.dumps(cuerpo, ensure_ascii=False))

    # Una foto vacía borraría el inventario que ya hay.
    def test_un_estado_sin_recursos_no_se_envia(self):
        vacio = {"values": {"root_module": {"resources": []}}}
        codigo, llamadas, _, errores = self.correr(vacio)
        self.assertEqual((codigo, llamadas), (1, []))
        self.assertIn("no se envía nada", errores)

    def test_una_entrada_ilegible_o_ajena_no_se_envia(self):
        for contenido in ("esto no es JSON", {"resource_changes": []}, [1, 2]):
            codigo, llamadas, _, errores = self.correr(contenido)
            self.assertEqual((codigo, llamadas), (1, []))
            self.assertIn("no se envía nada", errores)

    def test_sin_token_no_llama_a_la_api(self):
        codigo, llamadas, _, errores = self.correr(ESTADO, entorno={})
        self.assertEqual((codigo, llamadas), (2, []))
        self.assertIn("API_TOKEN", errores)

    def test_un_rechazo_de_la_api_no_muestra_el_token(self):
        def rechaza(url, token, metodo="GET", cuerpo=None, clave=None):
            raise urllib.error.HTTPError(url, 403, "Forbidden", None, None)

        codigo, _, salida, errores = self.correr(ESTADO, pedir_fn=rechaza)
        self.assertEqual(codigo, 1)
        self.assertIn("403", errores)
        self.assertNotIn("token-de-prueba", salida + errores)

    def test_seco_no_necesita_token_ni_envia(self):
        codigo, llamadas, salida, _ = self.correr(ESTADO, ("--seco",), entorno={})
        self.assertEqual((codigo, llamadas), (0, []))
        self.assertEqual(len(json.loads(salida)["recursos"]), 5)


if __name__ == "__main__":
    unittest.main()
