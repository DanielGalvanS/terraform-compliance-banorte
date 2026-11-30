#!/usr/bin/env bash
# Pruebas de conectividad de dev (DEV-29, HU06): comprueba que la red deja
# pasar lo que debe, bloquea lo que debe y que rutas y gateways son los del
# diseño. Ver docs/conectividad.md.
#
# Se corre desde un equipo con gcloud y sesión iniciada (Cloud Shell sirve):
#
#   scripts/conectividad/probar.sh
#
# Lo de la nube (rutas, NAT, IP públicas, reglas, logs) se pregunta con gcloud.
# Lo de dentro de la red se prueba entrando a vm-mdc-dev-01 por IAP.
#
# Variables que se pueden sobrescribir:
#   PROYECTO    proyecto de GCP (por omisión, el de gcloud config)
#   NOMBRE      prefijo de los recursos (mdc-dev)
#   REGION      región (us-central1)
#   ZONA        zona de las VMs (us-central1-a)
#   SQL_IP      IP privada de Cloud SQL, si no se tiene permiso para leerla
#   RESULTADOS  carpeta del reporte (./resultados-conectividad)
#
# Sale con 1 si alguna prueba no cumple. Una prueba que no se pudo verificar
# (por ejemplo, por falta de permiso de lectura) no cuenta como cumplida: se
# reporta aparte para que se vea qué falta.

set -uo pipefail

PROYECTO="${PROYECTO:-$(gcloud config get-value project 2>/dev/null)}"
NOMBRE="${NOMBRE:-mdc-dev}"
REGION="${REGION:-us-central1}"
ZONA="${ZONA:-us-central1-a}"
RESULTADOS="${RESULTADOS:-$(pwd)/resultados-conectividad}"
ORIGEN="vm-${NOMBRE}-01"
DESTINO="vm-${NOMBRE}-02"

# Rango fijo de IAP, el mismo de infra/modules/firewall.
RANGO_IAP="35.235.240.0/20"

[ -n "${PROYECTO}" ] || {
  echo "error: no hay proyecto. Usa PROYECTO=... o gcloud config set project" >&2
  exit 2
}

info() { printf '[%s] %s\n' "$(date +%H:%M:%S)" "$*" >&2; }

FILAS=()
NO_CUMPLE=0
SIN_VERIFICAR=0

# registrar ID ESPERADO DESCRIPCION RESULTADO DETALLE
#   RESULTADO: cumple | no_cumple | sin_verificar
registrar() {
  local id="$1" esperado="$2" descripcion="$3" resultado="$4" detalle="$5" marca
  case "${resultado}" in
    cumple) marca="✅ Cumple" ;;
    no_cumple)
      marca="❌ No cumple"
      NO_CUMPLE=$((NO_CUMPLE + 1))
      ;;
    *)
      marca="⚠️ Sin verificar"
      SIN_VERIFICAR=$((SIN_VERIFICAR + 1))
      ;;
  esac
  FILAS+=("| ${id} | ${descripcion} | ${esperado} | ${marca} | ${detalle} |")
  printf '%-4s %-16s %s — %s\n' "${id}" "${marca}" "${descripcion}" "${detalle}" >&2
}

g() { gcloud --project="${PROYECTO}" --quiet "$@" 2>/dev/null; }

# si CONDICION_CUMPLIDA ID ESPERADO DESCRIPCION DETALLE_SI DETALLE_NO
# El primer argumento es "1" si la prueba cumple.
si() {
  if [ "$1" = 1 ]; then
    registrar "$2" "$3" "$4" cumple "$5"
  else
    registrar "$2" "$3" "$4" no_cumple "$6"
  fi
}
es() { if [ "$1" = "$2" ]; then echo 1; else echo 0; fi; }

# --- Datos de partida -------------------------------------------------------

info "proyecto ${PROYECTO}, red ${NOMBRE}"
IP_DESTINO="$(g compute instances describe "${DESTINO}" --zone="${ZONA}" \
  --format='value(networkInterfaces[0].networkIP)')"
[ -n "${IP_DESTINO}" ] || {
  echo "error: no se pudo leer ${DESTINO}. ¿Tienes permiso de Compute en ${PROYECTO}?" >&2
  exit 2
}
if [ -z "${SQL_IP:-}" ]; then
  SQL_IP="$(g sql instances describe "sql-${NOMBRE}-01" \
    --format='value(ipAddresses[0].ipAddress)')"
fi

# --- Dentro de la red, desde la VM de origen -------------------------------

# Cada sondeo imprime "clave=valor". Para TCP se distingue el motivo:
#   abierto    algo escucha y el firewall lo dejó pasar
#   rechazado  el paquete llegó a la VM, pero nada escucha en ese puerto:
#              el firewall sí lo dejó pasar
#   bloqueado  no hubo respuesta en 5 s: el firewall de GCP descarta en
#              silencio, así que eso es un bloqueo
# Solo usa bash, ping, curl e ip, que ya trae Debian 12: no instala nada.
IFS= read -r -d '' SONDEO <<'REMOTO' || true
tcp() {
  timeout 5 bash -c "exec 3<>/dev/tcp/$1/$2" 2>/dev/null
  case $? in
    0) echo abierto ;;
    124) echo bloqueado ;;
    *) echo rechazado ;;
  esac
}
echo "ssh_iap=ok"
if ping -c 3 -W 2 -q "${DESTINO}" >/dev/null 2>&1; then echo "ping=ok"; else echo "ping=falla"; fi
echo "tcp_5201=$(tcp "${DESTINO}" 5201)"
echo "tcp_22=$(tcp "${DESTINO}" 22)"
echo "tcp_8080=$(tcp "${DESTINO}" 8080)"
echo "internet=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 10 https://www.gstatic.com/generate_204 2>/dev/null || echo 000)"
if [ -n "${SQL_IP}" ]; then echo "tcp_sql=$(tcp "${SQL_IP}" 5432)"; else echo "tcp_sql=sin_ip"; fi
echo "ruta=$(ip route show default | head -n 1 | tr ' ' '_')"
REMOTO

mkdir -p "${RESULTADOS}"
info "entrando a ${ORIGEN} por IAP (errores en ${RESULTADOS}/ssh.log)"
SALIDA="$(gcloud compute ssh "${ORIGEN}" --project="${PROYECTO}" --zone="${ZONA}" \
  --tunnel-through-iap --quiet \
  --command="DESTINO='${IP_DESTINO}' SQL_IP='${SQL_IP:-}' bash -s" \
  <<<"${SONDEO}" 2>"${RESULTADOS}/ssh.log")"

valor() { printf '%s\n' "${SALIDA}" | sed -n "s/^$1=//p" | head -n 1; }

if [ "$(valor ssh_iap)" = ok ]; then
  registrar C01 Permitido "SSH a ${ORIGEN} por IAP" cumple "sesión abierta con --tunnel-through-iap"
else
  registrar C01 Permitido "SSH a ${ORIGEN} por IAP" no_cumple \
    "no se pudo entrar; revisar roles IAP-secured Tunnel User y OS Login"
fi

if [ -n "${SALIDA}" ]; then
  si "$(es "$(valor ping)" ok)" C02 Permitido "ping ${ORIGEN} → ${DESTINO} (${IP_DESTINO})" \
    "responde" "sin respuesta"

  r="$(valor tcp_5201)"
  case "${r}" in
    abierto | rechazado) registrar C03 Permitido "TCP 5201 (iperf3) entre VMs" cumple "el paquete llega (${r})" ;;
    *) registrar C03 Permitido "TCP 5201 (iperf3) entre VMs" no_cumple "${r:-sin dato}" ;;
  esac

  r="$(valor internet)"
  si "$(es "${r}" 204)" C04 Permitido "Salida a internet sin IP pública (Cloud NAT)" \
    "HTTP ${r}" "HTTP ${r:-sin dato}"

  r="$(valor tcp_sql)"
  case "${r}" in
    abierto) registrar C05 Permitido "Cloud SQL por IP privada (${SQL_IP}:5432)" cumple "conecta" ;;
    sin_ip) registrar C05 Permitido "Cloud SQL por IP privada" sin_verificar "falta SQL_IP o permiso cloudsql.instances.get" ;;
    *) registrar C05 Permitido "Cloud SQL por IP privada (${SQL_IP}:5432)" no_cumple "${r:-sin dato}" ;;
  esac

  # El 22 sí escucha en la VM de destino: si llegara, saldría "abierto".
  r="$(valor tcp_22)"
  si "$(es "${r}" bloqueado)" C06 Bloqueado "SSH entre VMs por la red interna (TCP 22)" \
    "sin respuesta en 5 s" "${r:-sin dato}"

  r="$(valor tcp_8080)"
  si "$(es "${r}" bloqueado)" C07 Bloqueado "Puerto interno no declarado (TCP 8080)" \
    "sin respuesta en 5 s" "${r:-sin dato}"

  RUTA_VM="$(valor ruta | tr '_' ' ')"
  case "${RUTA_VM}" in
    "default via "*) registrar C10 Ruta "Ruta por defecto dentro de la VM" cumple "\`${RUTA_VM}\`" ;;
    *) registrar C10 Ruta "Ruta por defecto dentro de la VM" no_cumple "${RUTA_VM:-sin ruta}" ;;
  esac
else
  for id in C02 C03 C04 C05 C06 C07 C10; do
    registrar "${id}" "—" "Prueba desde ${ORIGEN}" sin_verificar "no se pudo entrar a la VM (ver C01)"
  done
fi

# --- Desde fuera: lo que internet no debe poder alcanzar -------------------

externas=""
for vm in "${ORIGEN}" "${DESTINO}"; do
  ip="$(g compute instances describe "${vm}" --zone="${ZONA}" \
    --format='value(networkInterfaces[0].accessConfigs[0].natIP)')"
  [ -n "${ip}" ] && externas="${externas} ${vm}=${ip}"
done
si "$(es "${externas}" "")" C08 Bloqueado "Entrada desde internet a las VMs" \
  "ninguna VM tiene IP pública" "IP pública en:${externas}"

origen_ssh="$(g compute firewall-rules describe "${NOMBRE}-permitir-ssh-iap" --format='value(sourceRanges)')"
case "${origen_ssh}" in
  "${RANGO_IAP}") registrar C09 Bloqueado "SSH solo desde el rango de IAP" cumple "sourceRanges = ${origen_ssh}" ;;
  "") registrar C09 Bloqueado "SSH solo desde el rango de IAP" sin_verificar "sin permiso compute.firewalls.get" ;;
  *) registrar C09 Bloqueado "SSH solo desde el rango de IAP" no_cumple "sourceRanges = ${origen_ssh}" ;;
esac

ipv4_sql="$(g sql instances describe "sql-${NOMBRE}-01" --format='value(settings.ipConfiguration.ipv4Enabled)')"
case "${ipv4_sql}" in
  False) registrar C11 Bloqueado "Cloud SQL sin IP pública" cumple "ipv4Enabled = False" ;;
  "") registrar C11 Bloqueado "Cloud SQL sin IP pública" sin_verificar "sin permiso cloudsql.instances.get" ;;
  *) registrar C11 Bloqueado "Cloud SQL sin IP pública" no_cumple "ipv4Enabled = ${ipv4_sql}" ;;
esac

# --- Rutas y gateways -------------------------------------------------------

gw="$(g compute routes list --filter="destRange=0.0.0.0/0 AND network~/networks/${NOMBRE}\$" \
  --format='value(nextHopGateway)' | head -n 1)"
case "${gw}" in
  *default-internet-gateway) registrar C12 Ruta "Ruta 0.0.0.0/0 al gateway de internet" cumple "next hop default-internet-gateway" ;;
  "") registrar C12 Ruta "Ruta 0.0.0.0/0 al gateway de internet" sin_verificar "sin ruta visible o sin permiso compute.routes.list" ;;
  *) registrar C12 Ruta "Ruta 0.0.0.0/0 al gateway de internet" no_cumple "next hop ${gw##*/}" ;;
esac

ips_nat="$(g compute routers get-status "${NOMBRE}-router" --region="${REGION}" \
  --format='value(result.natStatus[0].autoAllocatedNatIps)')"
if [ -n "${ips_nat}" ]; then
  registrar C13 Ruta "Cloud NAT activo con IP de salida" cumple "${NOMBRE}-nat: ${ips_nat}"
else
  registrar C13 Ruta "Cloud NAT activo con IP de salida" sin_verificar "sin estado del router (permiso compute.routers.get)"
fi

peering="$(g compute networks describe "${NOMBRE}" --format='value(peerings[0].name,peerings[0].state)')"
case "${peering}" in
  *ACTIVE*) registrar C14 Ruta "Peering privado hacia Cloud SQL" cumple "$(echo "${peering}" | tr '\t' ' ')" ;;
  "") registrar C14 Ruta "Peering privado hacia Cloud SQL" sin_verificar "sin peering visible o sin permiso compute.networks.get" ;;
  *) registrar C14 Ruta "Peering privado hacia Cloud SQL" no_cumple "$(echo "${peering}" | tr '\t' ' ')" ;;
esac

# --- El bloqueo queda en los logs ------------------------------------------

# C07 acaba de intentar el 8080. La regla de denegar tiene log_config, así que
# ese intento debe aparecer. Los logs tardan uno o dos minutos en llegar.
if [ -n "${SALIDA}" ]; then
  filtro="logName=\"projects/${PROYECTO}/logs/compute.googleapis.com%2Ffirewall\"
    AND jsonPayload.rule_details.reference:\"${NOMBRE}-denegar-ingreso\"
    AND jsonPayload.connection.dest_port=8080"
  encontrado=""
  for intento in 1 2 3 4 5 6; do
    info "buscando el bloqueo en los logs del firewall (${intento}/6)"
    encontrado="$(g logging read "${filtro}" --freshness=15m --limit=1 --format='value(timestamp)')"
    [ -n "${encontrado}" ] && break
    sleep 30
  done
  if [ -n "${encontrado}" ]; then
    registrar C15 Registro "El bloqueo queda en los logs del firewall" cumple "regla ${NOMBRE}-denegar-ingreso, ${encontrado}"
  else
    registrar C15 Registro "El bloqueo queda en los logs del firewall" sin_verificar "no apareció en 3 min o sin permiso logging.logEntries.list"
  fi
fi

# --- Reporte ----------------------------------------------------------------

mkdir -p "${RESULTADOS}"
REPORTE="${RESULTADOS}/conectividad-$(date -u +%Y%m%dT%H%M%SZ).md"
{
  echo "# Conectividad de ${NOMBRE}"
  echo
  echo "- Fecha (UTC): $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "- Origen de las pruebas internas: ${ORIGEN}"
  echo "- Destino: ${DESTINO} (${IP_DESTINO})"
  echo "- Cumplen: $((${#FILAS[@]} - NO_CUMPLE - SIN_VERIFICAR)) · No cumplen: ${NO_CUMPLE} · Sin verificar: ${SIN_VERIFICAR}"
  echo
  echo "| ID | Prueba | Esperado | Resultado | Detalle |"
  echo "| --- | --- | --- | --- | --- |"
  printf '%s\n' "${FILAS[@]}" | sort
} >"${REPORTE}"

info "reporte en ${REPORTE}"
cat "${REPORTE}"
[ "${NO_CUMPLE}" -eq 0 ]
