import json
import unittest

import avisar_slack as a

BLOQUEADO = {
    "resultado": "bloqueado",
    "motivo": "2 violaciones",
    "violaciones": [
        {"control": "CO-NET-01", "mensaje": "expone el 22 a 0.0.0.0/0"},
        {"control": "CO-TAG-01", "mensaje": "faltan etiquetas"},
    ],
}
CTX = {"PR_NUMERO": "35", "PR_TITULO": "abre ssh", "PR_URL": "https://github.com/o/r/pull/35",
       "CORRIDA_URL": "https://github.com/o/r/actions/runs/1", "AMBIENTE": "dev"}


class Respuesta:
    def __init__(self, status):
        self.status = status

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False


class PruebasMensajes(unittest.TestCase):
    def test_conforme_no_avisa(self):
        self.assertIsNone(a.mensaje_veredicto({"resultado": "conforme", "violaciones": []}, CTX))

    def test_bloqueado_lista_controles_y_enlaces(self):
        texto = a.mensaje_veredicto(BLOQUEADO, CTX)["text"]
        self.assertIn("bloqueado", texto)
        self.assertIn("`CO-NET-01`", texto)
        self.assertIn("<https://github.com/o/r/pull/35|PR #35 · abre ssh>", texto)
        self.assertIn("actions/runs/1", texto)

    def test_error_avisa_con_motivo(self):
        texto = a.mensaje_veredicto({"resultado": "error", "motivo": "plan ilegible", "violaciones": []}, CTX)["text"]
        self.assertIn(":warning:", texto)
        self.assertIn("plan ilegible", texto)

    def test_titulo_no_puede_mencionar_al_canal(self):
        ctx = dict(CTX, PR_TITULO="<!channel> <http://malo|clic> & más")
        texto = a.mensaje_veredicto(BLOQUEADO, ctx)["text"]
        self.assertNotIn("<!channel>", texto)
        self.assertNotIn("<http://malo", texto)
        self.assertIn("&lt;!channel&gt;", texto)

    def test_muchas_violaciones_se_resumen(self):
        v = dict(BLOQUEADO, violaciones=[{"control": f"C{i}", "mensaje": "m"} for i in range(15)])
        texto = a.mensaje_veredicto(v, CTX)["text"]
        self.assertIn("… y 5 más", texto)

    def test_drift(self):
        rep = {"resultado": "drift", "ambiente": "dev",
               "cambios": [{"recurso": "google_compute_instance.vm", "acciones": ["update"]}]}
        texto = a.mensaje_drift(rep, CTX)["text"]
        self.assertIn("Drift en dev", texto)
        self.assertIn("google_compute_instance.vm", texto)
        self.assertIsNone(a.mensaje_drift({"resultado": "sin_drift"}, CTX))
        self.assertIn("sin revisar", a.mensaje_drift({"resultado": "error", "ambiente": "dev"}, CTX)["text"])


class PruebasMain(unittest.TestCase):
    def setUp(self):
        import tempfile, os
        self.dir = tempfile.mkdtemp()
        self.archivo = os.path.join(self.dir, "v.json")
        with open(self.archivo, "w", encoding="utf-8") as f:
            json.dump(BLOQUEADO, f)
        self.enviados = []

    def abrir(self, peticion, timeout):
        self.enviados.append(json.loads(peticion.data))
        return Respuesta(200)

    def test_sin_webhook_no_envia(self):
        self.assertEqual(a.main(["x", "veredicto", self.archivo], {}, self.abrir), 0)
        self.assertEqual(self.enviados, [])

    def test_envia_con_webhook(self):
        env = dict(CTX, SLACK_WEBHOOK_URL="https://hooks.slack.com/services/x")
        self.assertEqual(a.main(["x", "veredicto", self.archivo], env, self.abrir), 0)
        self.assertEqual(len(self.enviados), 1)

    def test_slack_caido_no_falla(self):
        def roto(*_a, **_k):
            raise OSError("sin red")
        env = dict(CTX, SLACK_WEBHOOK_URL="https://hooks.slack.com/services/x")
        self.assertEqual(a.main(["x", "veredicto", self.archivo], env, roto), 0)

    def test_archivo_ilegible_no_falla(self):
        env = {"SLACK_WEBHOOK_URL": "https://hooks.slack.com/services/x"}
        self.assertEqual(a.main(["x", "veredicto", "/no/existe.json"], env, self.abrir), 0)

    def test_uso_incorrecto(self):
        self.assertEqual(a.main(["x"], {}, self.abrir), 2)


if __name__ == "__main__":
    unittest.main()
