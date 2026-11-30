#!/usr/bin/env bash
# Prepara Cloud SQL para la API (DEV-43): crea la base y el usuario de la API
# y guarda la cadena de conexión en el secreto conexion-base-api.
#
# Se corre UNA vez por ambiente, después del apply que crea el secreto vacío y
# antes de activar base_api en Terraform. Ver docs/despliegue.md, «Base de
# datos de la API».
#
#   scripts/base/preparar_base_api.sh            # primera vez
#   scripts/base/preparar_base_api.sh --rotar    # contraseña nueva
#
# Por qué fuera de Terraform: si Terraform creara el usuario, la contraseña
# quedaría en su estado en texto plano. Aquí se genera, va directo al usuario
# de Cloud SQL y al secreto, y no se imprime ni se escribe a disco.
#
# Variables que se pueden sobrescribir:
#   PROYECTO   proyecto de GCP (por omisión, el de gcloud config)
#   INSTANCIA  instancia de Cloud SQL (sql-mdc-dev-01)
#   BASE       nombre de la base (cumplimiento)
#   USUARIO    usuario de la API (api)
#   SECRETO    secreto donde se guarda la conexión (conexion-base-api)
#
# Permisos de quien lo corre: roles/cloudsql.admin y
# roles/secretmanager.viewer más roles/secretmanager.secretVersionAdder (o
# roles/secretmanager.admin) en el proyecto.

set -euo pipefail

PROYECTO="${PROYECTO:-$(gcloud config get-value project 2>/dev/null)}"
INSTANCIA="${INSTANCIA:-sql-mdc-dev-01}"
BASE="${BASE:-cumplimiento}"
USUARIO="${USUARIO:-api}"
SECRETO="${SECRETO:-conexion-base-api}"
ROTAR=false

case "${1:-}" in
  "") ;;
  --rotar) ROTAR=true ;;
  *)
    echo "uso: $0 [--rotar]" >&2
    exit 2
    ;;
esac

info() { printf '[%s] %s\n' "$(date +%H:%M:%S)" "$*" >&2; }
fallar() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}
g() { gcloud --project="${PROYECTO}" --quiet "$@"; }

[ -n "${PROYECTO}" ] || fallar "no hay proyecto: usa PROYECTO=... o gcloud config set project"

# --- Comprobaciones antes de tocar nada ---------------------------------------

# Sin permiso de lectura, gcloud también falla aquí: se distingue para no
# mandar a alguien a aplicar Terraform cuando lo que le falta es un rol.
if ! error_secreto="$(g secrets describe "${SECRETO}" 2>&1 >/dev/null)"; then
  case "${error_secreto}" in
    *NOT_FOUND* | *"not found"*)
      fallar "no existe el secreto ${SECRETO}. Primero hay que aplicar Terraform (Aplicar cambios) con base_api = false." ;;
    *PERMISSION_DENIED* | *"does not have"* | *"Permission"*)
      fallar "no tienes permiso para ver el secreto ${SECRETO}. Hacen falta roles/secretmanager.viewer y roles/secretmanager.secretVersionAdder (o roles/secretmanager.admin), además de roles/cloudsql.admin." ;;
    *)
      fallar "no se pudo leer el secreto ${SECRETO}: ${error_secreto}" ;;
  esac
fi

IP="$(g sql instances describe "${INSTANCIA}" \
  --format='value(ipAddresses[0].ipAddress)' 2>/dev/null)" ||
  fallar "no se pudo leer ${INSTANCIA}. ¿Existe y tienes roles/cloudsql.admin?"
[ -n "${IP}" ] || fallar "${INSTANCIA} no tiene IP"

usuario_existe=false
if g sql users list --instance="${INSTANCIA}" --format='value(name)' | grep -qx "${USUARIO}"; then
  usuario_existe=true
fi
if [ "${usuario_existe}" = true ] && [ "${ROTAR}" = false ]; then
  fallar "el usuario ${USUARIO} ya existe. Para cambiar su contraseña usa --rotar."
fi

# --- Base ---------------------------------------------------------------------

if g sql databases describe "${BASE}" --instance="${INSTANCIA}" >/dev/null 2>&1; then
  info "la base ${BASE} ya existe"
else
  info "creando la base ${BASE}"
  g sql databases create "${BASE}" --instance="${INSTANCIA}" >/dev/null
fi

# --- Usuario y contraseña -----------------------------------------------------

# 48 caracteres hexadecimales: sin símbolos que haya que escapar en la URL.
# Vive solo en esta variable; nunca se imprime.
umask 077
CONTRASENA="$(openssl rand -hex 24)"

if [ "${usuario_existe}" = true ]; then
  info "cambiando la contraseña de ${USUARIO}"
  g sql users set-password "${USUARIO}" --instance="${INSTANCIA}" \
    --password="${CONTRASENA}" >/dev/null
else
  info "creando el usuario ${USUARIO}"
  g sql users create "${USUARIO}" --instance="${INSTANCIA}" \
    --password="${CONTRASENA}" >/dev/null
fi

# --- Secreto ------------------------------------------------------------------

# sslmode=require: la instancia solo acepta conexiones cifradas
# (ssl_mode = ENCRYPTED_ONLY en infra/modules/sql).
info "guardando la conexión en el secreto ${SECRETO}"
printf 'postgres://%s:%s@%s:5432/%s?sslmode=require' \
  "${USUARIO}" "${CONTRASENA}" "${IP}" "${BASE}" |
  g secrets versions add "${SECRETO}" --data-file=- >/dev/null
unset CONTRASENA

info "listo: base ${BASE}, usuario ${USUARIO}, conexión en ${SECRETO} (IP ${IP})"
if [ "${ROTAR}" = true ]; then
  info "la API sigue con la contraseña vieja hasta su siguiente revisión: corre Desplegar aplicaciones"
else
  info "siguiente paso: PR que cambia base_api a true en infra/environments/dev"
fi
