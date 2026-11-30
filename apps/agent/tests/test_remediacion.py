"""PR de remediación (DEV-50): plantillas deterministas y orquestación sin red.

Las plantillas se prueban sobre copias temporales de Terraform; git y gh se
sustituyen por un ejecutor falso que registra los comandos.
"""

from __future__ import annotations

import subprocess
from pathlib import Path

import pytest

from agente import remediacion
from agente.catalogo import RAIZ_REPO
from agente.cli import main
from agente.esquemas import Clasificacion, Decision

from conftest import DATOS, FIXTURES, ModeloFalso

AMBIENTE = """\
locals {
  etiquetas = {
    duenio              = "equipo"
    ambiente            = "dev"
    clasificacion_datos = "interno"
    centro_costos       = "cc-1"
    marco_aplicable     = "cis-gcp"
  }
}

module "firewall" {
  source = "../../modules/firewall"
  nombre = "x"
}

module "secretos" {
  source    = "../../modules/secrets"
  etiquetas = local.etiquetas
}

# Un SSH abierto en la raíz del ambiente.
resource "google_compute_firewall" "abierta" {
  name      = "abierta"
  network   = "red"
  direction = "INGRESS"

  allow {
    protocol = "tcp"
    ports    = ["22", "3389"]
  }

  source_ranges = ["0.0.0.0/0", "::/0", "10.0.0.0/8"]
}

resource "google_storage_bucket" "sin_etiquetas" {
  name     = "b"
  location = "US"

  versioning {
    enabled = true
  }
}

resource "google_storage_bucket" "con_literal" {
  name   = "c"
  labels = { duenio = "yo" }
}
"""

FIREWALL = """\
locals {
  rango_iap = "35.235.240.0/20"
}

resource "google_compute_firewall" "ssh" {
  name    = "${var.nombre}-ssh"
  network = "red"

  allow {
    protocol = "tcp"
    ports    = ["22"]
  }

  # source_ranges = ["0.0.0.0/0"] en un comentario no cuenta
  source_ranges = ["0.0.0.0/0"]
}

resource "google_compute_firewall" "web_y_ssh" {
  name = "web"
  allow {
    protocol = "tcp"
    ports    = ["22", "443"]
  }
  source_ranges = ["0.0.0.0/0"]
}

resource "google_compute_firewall" "por_variable" {
  name = "v"
  allow {
    protocol = "tcp"
    ports    = ["22"]
  }
  source_ranges = var.origenes
}

resource "google_compute_firewall" "denegar" {
  name = "d"
  deny {
    protocol = "all"
  }
  source_ranges = ["0.0.0.0/0"]
}
"""

SECRETOS = """\
variable "etiquetas" {
  type = map(string)
}

resource "google_secret_manager_secret" "estos" {
  for_each = var.secretos

  project   = var.project_id
  secret_id = each.key

  replication {
    auto {}
  }
}

resource "google_secret_manager_secret" "ya" {
  secret_id = "ya"
  labels    = var.etiquetas
}
"""


@pytest.fixture
def repo(tmp_path: Path) -> Path:
    for ruta, texto in {
        "infra/environments/dev/main.tf": AMBIENTE,
        "infra/modules/firewall/main.tf": FIREWALL,
        "infra/modules/secrets/main.tf": SECRETOS,
    }.items():
        (tmp_path / ruta).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / ruta).write_text(texto, encoding="utf-8")
    return tmp_path


def aplicar(repo: Path, control: str, recurso: str) -> str:
    ubicacion = remediacion.localizar(repo, recurso)
    texto = ubicacion.archivo.read_text(encoding="utf-8")
    nuevo, _ = remediacion.PLANTILLAS[control](texto, ubicacion)
    ubicacion.archivo.write_text(nuevo, encoding="utf-8")
    return nuevo


def omitido(repo: Path, control: str, recurso: str) -> str:
    with pytest.raises(remediacion.Omitido) as error:
        aplicar(repo, control, recurso)
    return str(error.value)


# --- CO-NET-01 ---------------------------------------------------------------


def test_net01_cambia_el_origen_abierto_por_iap_en_un_modulo(repo):
    nuevo = aplicar(repo, "CO-NET-01", "module.firewall.google_compute_firewall.ssh")

    assert '  source_ranges = ["35.235.240.0/20"]\n' in nuevo
    # El comentario y las demás reglas no se tocan.
    assert '# source_ranges = ["0.0.0.0/0"] en un comentario no cuenta' in nuevo
    assert nuevo.count('"0.0.0.0/0"') == FIREWALL.count('"0.0.0.0/0"') - 1


def test_net01_quita_ipv6_abierto_y_conserva_los_demas_rangos(repo):
    nuevo = aplicar(repo, "CO-NET-01", "google_compute_firewall.abierta")
    assert 'source_ranges = ["35.235.240.0/20", "10.0.0.0/8"]' in nuevo


def test_net01_es_idempotente(repo):
    recurso = "module.firewall.google_compute_firewall.ssh"
    primero = aplicar(repo, "CO-NET-01", recurso)
    assert "no hay nada que cambiar" in omitido(repo, "CO-NET-01", recurso)
    assert (repo / "infra/modules/firewall/main.tf").read_text(encoding="utf-8") == primero


@pytest.mark.parametrize(
    ("recurso", "motivo"),
    [
        ("module.firewall.google_compute_firewall.web_y_ssh", "también abre 443"),
        ("module.firewall.google_compute_firewall.por_variable", "no es una lista literal"),
        ("module.firewall.google_compute_firewall.denegar", "deny"),
        ("google_compute_firewall.allow_ssh", "no se encontró"),
        ("module.otro.google_compute_firewall.ssh", 'no se encontró module "otro"'),
        ("google_storage_bucket.sin_etiquetas", "solo aplica a google_compute_firewall"),
    ],
)
def test_net01_omite_lo_que_no_es_mecanico(repo, recurso, motivo):
    antes = {p: p.read_text(encoding="utf-8") for p in repo.rglob("*.tf")}
    assert motivo in omitido(repo, "CO-NET-01", recurso)
    assert {p: p.read_text(encoding="utf-8") for p in repo.rglob("*.tf")} == antes


def test_omite_si_el_recurso_es_ambiguo(repo):
    qa = repo / "infra/environments/qa/main.tf"
    qa.parent.mkdir(parents=True)
    qa.write_text('module "firewall" {\n  source = "../../modules/otro_firewall"\n}\n', encoding="utf-8")
    otro = repo / "infra/modules/otro_firewall/main.tf"
    otro.parent.mkdir(parents=True)
    otro.write_text(FIREWALL, encoding="utf-8")

    assert "ambiguo" in omitido(repo, "CO-NET-01", "module.firewall.google_compute_firewall.ssh")


# --- CO-TAG-01 ---------------------------------------------------------------


def test_tag01_agrega_la_variable_de_etiquetas_alineada(repo):
    nuevo = aplicar(repo, "CO-TAG-01", 'module.secretos.google_secret_manager_secret.estos["contrasena-sql"]')
    assert (
        "  project   = var.project_id\n"
        "  secret_id = each.key\n"
        "  labels    = var.etiquetas\n"
        "\n"
        "  replication {"
    ) in nuevo


def test_tag01_usa_el_local_del_ambiente(repo):
    nuevo = aplicar(repo, "CO-TAG-01", "google_storage_bucket.sin_etiquetas")
    assert '  name     = "b"\n  location = "US"\n  labels   = local.etiquetas\n\n  versioning {' in nuevo


def test_tag01_combina_etiquetas_literales_con_el_mapa(repo):
    nuevo = aplicar(repo, "CO-TAG-01", "google_storage_bucket.con_literal")
    assert '  labels = merge(local.etiquetas, { duenio = "yo" })' in nuevo


def test_tag01_es_idempotente(repo):
    recurso = "google_storage_bucket.sin_etiquetas"
    primero = aplicar(repo, "CO-TAG-01", recurso)
    assert "ya toma local.etiquetas" in omitido(repo, "CO-TAG-01", recurso)
    assert (repo / "infra/environments/dev/main.tf").read_text(encoding="utf-8") == primero


def test_tag01_omite_si_ya_viene_de_la_variable(repo):
    assert "faltan en los valores que recibe" in omitido(
        repo, "CO-TAG-01", "module.secretos.google_secret_manager_secret.ya"
    )


def test_tag01_no_inventa_valores_sin_mapa(repo):
    (repo / "infra/modules/firewall/main.tf").write_text(
        'resource "google_storage_bucket" "b" {\n  name = "b"\n}\n', encoding="utf-8"
    )
    assert "no se inventan valores" in omitido(repo, "CO-TAG-01", "module.firewall.google_storage_bucket.b")


def test_tag01_en_cloud_sql_va_en_settings(repo):
    (repo / "infra/environments/dev/sql.tf").write_text(
        'resource "google_sql_database_instance" "db" {\n'
        '  name = "db"\n'
        "\n"
        "  settings {\n"
        '    tier = "db-f1-micro"\n'
        "  }\n"
        "}\n",
        encoding="utf-8",
    )
    nuevo = aplicar(repo, "CO-TAG-01", "google_sql_database_instance.db")
    assert '    tier        = "db-f1-micro"\n    user_labels = local.etiquetas\n' in nuevo


def test_las_plantillas_no_rompen_los_modulos_reales():
    """Sobre infra/ real todo ya cumple: se omite con motivo y no se escribe nada."""
    for control, recurso in [
        ("CO-NET-01", "module.firewall.google_compute_firewall.permitir_ssh_iap"),
        ("CO-NET-01", "module.firewall.google_compute_firewall.denegar_ingreso"),
        ("CO-TAG-01", 'module.compute.google_compute_instance.estas["vm-mdc-dev-01"]'),
        ("CO-TAG-01", "module.sql.google_sql_database_instance.esta"),
    ]:
        ubicacion = remediacion.localizar(RAIZ_REPO, recurso)
        with pytest.raises(remediacion.Omitido):
            remediacion.PLANTILLAS[control](ubicacion.archivo.read_text(encoding="utf-8"), ubicacion)


# --- Orquestación ------------------------------------------------------------


def clasif(violacion: str, control: str, recurso: str | None, accion: str = "proponer_pr") -> Clasificacion:
    return Clasificacion(
        violacion=violacion,
        control=control,
        titulo_control=f"Título de {control}",
        severidad="Crítica",
        marcos=["CIS GCP"],
        recurso=recurso,
        mensaje=f"{control}: '{recurso}' incumple.",
        prioridad=1,
        explicacion="Explicación con @alguien y <b>html</b>.",
        riesgo="Acceso no autorizado.",
        remediacion="Acotar.",
        accion_sugerida=accion,
        confianza=90,
        citas=[control],
    )


def decision(*clasificaciones: Clasificacion) -> Decision:
    return Decision(
        ejecucion_id="ej-1",
        fecha="2026-11-29T00:00:00+00:00",
        origen="Plan",
        ambiente="Dev",
        commit="abc123",
        resultado_compuerta="bloqueado",
        motivo_compuerta="violaciones",
        estado="analizado",
        resumen="r",
        clasificaciones=list(clasificaciones),
        version_prompt="1",
        hash_entradas="sha256:x",
    )


class GitFalso:
    """Registra cada comando; ``status`` responde lo que se le indique."""

    def __init__(self, status: str = "", fallar: str | None = None):
        self.comandos: list[list[str]] = []
        self.status = status
        self.fallar = fallar

    def __call__(self, argumentos, **opciones):
        assert isinstance(argumentos, list), "siempre lista de argumentos, nunca shell"
        assert not opciones.get("shell")
        self.comandos.append(list(argumentos))
        salida, codigo = "", 0
        if argumentos[:3] == ["git", "status", "--porcelain"]:
            salida = self.status
        elif argumentos[:3] == ["git", "rev-parse", "--abbrev-ref"]:
            salida = "feat/x\n"
        elif argumentos[:2] == ["git", "rev-parse"]:
            salida = "abc123\n"
        elif argumentos[:3] == ["gh", "pr", "create"]:
            salida = "https://github.com/o/r/pull/99\n"
        if self.fallar and argumentos[:2] == self.fallar.split():
            codigo = 1
        return subprocess.CompletedProcess(argumentos, codigo, salida, "fallo simulado" if codigo else "")


VARIAS = (
    clasif("V01", "CO-NET-01", "module.firewall.google_compute_firewall.ssh"),
    clasif("V02", "CO-DB-01", "google_sql_database_instance.publica"),
    clasif("V03", "CO-TAG-01", "google_compute_instance.inexistente"),
    clasif("V04", "CO-NET-01", "module.firewall.google_compute_firewall.ssh"),
    clasif("V05", "CO-TAG-01", "google_storage_bucket.sin_etiquetas", accion="escalar_jira"),
)


def test_simular_no_llama_a_git_ni_escribe(repo):
    git = GitFalso()
    antes = {p: p.read_text(encoding="utf-8") for p in repo.rglob("*.tf")}

    propuestas = remediacion.proponer(decision(*VARIAS), raiz=repo, simular=True, ejecutor=git)

    assert git.comandos == []
    assert {p: p.read_text(encoding="utf-8") for p in repo.rglob("*.tf")} == antes
    por_control = {(p.control, p.recurso): p for p in propuestas}
    # El 22 y el 3389 de la misma regla son un solo PR; escalar_jira no entra.
    assert len(propuestas) == 3
    net = por_control[("CO-NET-01", "module.firewall.google_compute_firewall.ssh")]
    assert net.estado == "simulado" and net.violaciones == ["V01", "V04"]
    assert net.rama.startswith("remediacion/co-net-01-") and len(net.rama) == len("remediacion/co-net-01-") + 8
    assert '+  source_ranges = ["35.235.240.0/20"]' in net.diff
    assert remediacion.AVISO in net.cuerpo
    assert "## Violación" in net.cuerpo and "## Explicación del agente" in net.cuerpo
    assert "## Cambio propuesto" in net.cuerpo
    assert "@alguien" not in net.cuerpo and "<b>" not in net.cuerpo
    assert por_control[("CO-DB-01", "google_sql_database_instance.publica")].motivo == remediacion.SIN_PLANTILLA
    assert "no se encontró" in por_control[("CO-TAG-01", "google_compute_instance.inexistente")].motivo


def test_abre_el_pr_con_comandos_explicitos_y_nunca_fusiona(repo):
    git = GitFalso()
    propuestas = remediacion.proponer(decision(*VARIAS), raiz=repo, ejecutor=git)

    net = next(p for p in propuestas if p.control == "CO-NET-01")
    assert net.estado == "propuesto" and net.url == "https://github.com/o/r/pull/99"
    archivo = "infra/modules/firewall/main.tf"
    assert git.comandos[:3] == [
        ["git", "status", "--porcelain"],
        ["git", "rev-parse", "--abbrev-ref", "HEAD"],
        ["git", "rev-parse", "HEAD"],
    ]
    assert ["git", "switch", "-c", net.rama] in git.comandos
    assert ["git", "add", "--", archivo] in git.comandos
    commit = next(c for c in git.comandos if c[:2] == ["git", "commit"])
    assert "CO-NET-01" in commit[3] and "V01, V04" in commit[5]
    assert ["git", "push", "-u", "origin", net.rama] in git.comandos
    pr = next(c for c in git.comandos if c[:3] == ["gh", "pr", "create"])
    assert pr[pr.index("--base") + 1] == "main" and pr[pr.index("--head") + 1] == net.rama
    assert git.comandos[-1] == ["git", "switch", "feat/x"]
    for c in git.comandos:
        assert "merge" not in c
        assert not (c[:2] == ["git", "push"] and "main" in c)
    assert '"35.235.240.0/20"' in (repo / archivo).read_text(encoding="utf-8")


def test_se_niega_con_el_arbol_sucio(repo):
    git = GitFalso(status=" M infra/environments/dev/main.tf\n")
    propuestas = remediacion.proponer(decision(*VARIAS), raiz=repo, ejecutor=git)

    net = next(p for p in propuestas if p.control == "CO-NET-01")
    assert net.estado == "error" and "cambios sin commit" in net.motivo
    assert git.comandos == [["git", "status", "--porcelain"]]
    assert '"0.0.0.0/0"' in (repo / "infra/modules/firewall/main.tf").read_text(encoding="utf-8")


def test_si_falla_el_push_restaura_y_regresa(repo):
    git = GitFalso(fallar="git push")
    propuestas = remediacion.proponer(decision(*VARIAS), raiz=repo, ejecutor=git)

    net = next(p for p in propuestas if p.control == "CO-NET-01")
    assert net.estado == "error" and "push" in net.motivo
    assert not any(c[:2] == ["gh", "pr"] for c in git.comandos)
    assert git.comandos[-1] == ["git", "switch", "feat/x"]


@pytest.mark.parametrize(
    "argumentos",
    [
        ["gh", "pr", "merge", "99"],
        ["git", "merge", "remediacion/x"],
        ["git", "push", "origin", "main"],
        ["git", "push", "origin", "HEAD:refs/heads/main"],
        ["git", "push", "--force", "origin", "remediacion/x"],
    ],
)
def test_la_barrera_rechaza_fusionar_y_empujar_a_main(argumentos):
    git = GitFalso()
    with pytest.raises(remediacion.ErrorGit):
        remediacion._correr(git, argumentos, Path("."))
    assert git.comandos == []


def test_sin_proponer_pr_no_hay_nada(repo):
    git = GitFalso()
    d = decision(clasif("V01", "CO-NET-01", "module.firewall.google_compute_firewall.ssh", accion="escalar_jira"))
    assert remediacion.proponer(d, raiz=repo, ejecutor=git) == []
    assert git.comandos == []


def test_cli_proponer_pr_simulado(tmp_path, capsys, monkeypatch):
    llamadas = []
    monkeypatch.setattr(remediacion.subprocess, "run", lambda *a, **k: llamadas.append(a))
    import agente.cli as cli

    original = cli.analizar
    monkeypatch.setattr(cli, "analizar", lambda *a, **k: original(*a, **k, modelo=ModeloFalso(peticiones=[])))

    salida = tmp_path / "decision.json"
    codigo = main(
        [
            "analizar",
            "--veredicto", str(DATOS / "veredicto_violaciones.json"),
            "--plan", str(FIXTURES / "plan_violaciones.json"),
            "--salida", str(salida),
            "--proponer-pr", "--simular",
        ]
    )  # fmt: skip

    assert codigo == 0
    assert llamadas == []
    impreso = capsys.readouterr().out
    assert "remediación CO-NET-01" in impreso and "no se encontró" in impreso

