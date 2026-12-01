"""ID token de la cuenta del agente, para registrar su decisión en la API.

    python -m agente.token_api --cuenta app-agente@PROYECTO.iam.gserviceaccount.com \\
        --audiencia compliance-ops-api

El pipeline entra a GCP como ci-plan (Workload Identity Federation, sin
llaves). La API le da a ci-plan el rol Pipeline, que registra corridas y
hallazgos pero no decisiones: eso es del rol Agente, que la API solo reconoce
a la cuenta app-agente. Este módulo pide a IAM un ID token de app-agente
usando las credenciales del runner; funciona porque ci-plan, y solo ci-plan,
tiene roles/iam.serviceAccountOpenIdTokenCreator sobre esa cuenta
(infra/environments/dev/main.tf).

Imprime el token en la salida estándar y nada más. Si no lo consigue, termina
con código 1 y el motivo en la salida de error, sin el token.
"""

from __future__ import annotations

import argparse
import sys

ALCANCE = "https://www.googleapis.com/auth/cloud-platform"


def pedir(cuenta: str, audiencia: str) -> str:
    # Se importa aquí: el resto del paquete no depende de google-auth, que
    # llega como dependencia de google-adk.
    import google.auth
    from google.auth import impersonated_credentials
    from google.auth.transport.requests import Request

    origen, _ = google.auth.default(scopes=[ALCANCE])
    destino = impersonated_credentials.Credentials(
        source_credentials=origen,
        target_principal=cuenta,
        target_scopes=[ALCANCE],
    )
    token = impersonated_credentials.IDTokenCredentials(
        destino,
        target_audience=audiencia,
        # La API identifica a la cuenta por el correo del token.
        include_email=True,
    )
    token.refresh(Request())
    if not token.token:
        raise RuntimeError("IAM respondió sin token")
    return token.token


def principal(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--cuenta", required=True, help="Correo de la cuenta de servicio del agente")
    parser.add_argument("--audiencia", required=True, help="Audiencia que exige la API")
    args = parser.parse_args(argv)
    try:
        print(pedir(args.cuenta, args.audiencia))
    except Exception as error:  # noqa: BLE001 — cualquier fallo deja al agente sin API, no lo detiene
        print(f"sin token del agente: {type(error).__name__}: {str(error)[:300]}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(principal())
