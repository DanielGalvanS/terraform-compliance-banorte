# Pruebas de conectividad

Comprueba que la red de `dev` hace lo que dice el código: deja pasar lo que
debe, bloquea lo demás, y las rutas y gateways son los del diseño (DEV-29,
HU06).

> **Primera ejecución: 30 nov 2026 (UTC)** en `dev`: las 15 pruebas cumplen
> (resultados abajo).

## Qué se prueba

Cada prueba sale de una regla concreta de `infra/modules/firewall` o
`infra/modules/network`. Si alguien cambia la red, la prueba correspondiente
deja de cumplir.

| ID | Prueba | Esperado | Por qué (en el código) |
| --- | --- | --- | --- |
| C01 | SSH a `vm-mdc-dev-01` por IAP | Permitido | `permitir-ssh-iap`: 22 desde `35.235.240.0/20` |
| C02 | `ping` de 01 a 02 | Permitido | `permitir-icmp-interno`: ICMP desde la subred |
| C03 | TCP 5201 de 01 a 02 | Permitido | `permitir-interno`: 443 y 5201 desde la subred |
| C04 | Salida a internet desde una VM sin IP pública | Permitido | Cloud NAT `mdc-dev-nat` |
| C05 | Cloud SQL por IP privada, puerto 5432 | Permitido | Peering de servicios privados |
| C06 | SSH de 01 a 02 por la red interna | Bloqueado | El 22 solo se abre al rango de IAP |
| C07 | TCP 8080 de 01 a 02 | Bloqueado | Puerto no declarado: lo atrapa `denegar-ingreso` |
| C08 | Entrada desde internet a las VMs | Bloqueado | Sin `access_config`: no hay IP pública |
| C09 | La regla de SSH solo admite el rango de IAP | Bloqueado | Lo que vigila `CO-NET-01` en la compuerta |
| C10 | Ruta por defecto dentro de la VM | Ruta | Sale por el gateway de la subred |
| C11 | Cloud SQL sin IP pública | Bloqueado | `ipv4_enabled = false` (`CO-DB-01`) |
| C12 | Ruta `0.0.0.0/0` de la VPC | Ruta | Next hop `default-internet-gateway` |
| C13 | Cloud NAT activo | Ruta | El router tiene IP de salida asignada |
| C14 | Peering hacia Cloud SQL activo | Ruta | `servicenetworking`, estado `ACTIVE` |
| C15 | El bloqueo de C07 queda en los logs | Registro | `denegar-ingreso` tiene `log_config` |

### Cómo se distingue "permitido" de "bloqueado"

El firewall de GCP **descarta en silencio**: no contesta nada. Por eso cada
prueba TCP tiene tres resultados posibles:

| Resultado | Qué pasó | Qué significa |
| --- | --- | --- |
| `abierto` | Conectó | El firewall lo dejó pasar y algo escucha |
| `rechazado` | La VM contestó "no hay nadie en ese puerto" | El firewall **sí** lo dejó pasar |
| `bloqueado` | Nada en 5 segundos | El firewall lo descartó |

Así, C03 cumple aunque `iperf3` no esté corriendo (`rechazado` basta), y C06
es una prueba real: en la VM de destino sí hay un SSH escuchando en el 22, así
que si el firewall lo dejara pasar saldría `abierto`.

## Cómo se corre

Desde **Cloud Shell** (el botón `>_` de la consola de Google Cloud), que ya
trae `gcloud` con tu sesión:

```bash
git clone https://github.com/DanielGalvanS/terraform-compliance-banorte.git
cd terraform-compliance-banorte
gcloud config set project TU-PROYECTO   # Cloud Shell suele traerlo ya
scripts/conectividad/probar.sh
```

Tarda unos 4 minutos, casi todos esperando a que el bloqueo de C07 llegue a
los logs. Al final imprime la tabla y la guarda en
`resultados-conectividad/conectividad-<fecha>.md`. Si algo no cumple, termina
con código 1.

No instala nada en las VMs: usa `bash`, `ping`, `curl` e `ip`, que ya trae
Debian 12.

### Permisos que necesita quien lo corre

| Para | Rol |
| --- | --- |
| Entrar por IAP (C01–C07, C10, C15) | `roles/iap.tunnelResourceAccessor`, `roles/compute.osLogin` y `roles/iam.serviceAccountUser` sobre la cuenta de servicio de la VM |
| Leer VMs, reglas, rutas, router y red (C08, C09, C12–C14) | `roles/compute.viewer` |
| Leer Cloud SQL (C05, C11) | `roles/cloudsql.viewer` |
| Leer los logs del firewall (C15) | `roles/logging.viewer` |

Sin un permiso de lectura, la prueba sale **⚠️ Sin verificar** en vez de
cumplir. Así se ve qué faltó, en lugar de dar por buena una prueba que no se
hizo. Si no tienes permiso para leer Cloud SQL, puedes pasarle la IP privada:
`SQL_IP=10.x.x.x scripts/conectividad/probar.sh`.

## Resultados

Corrida del 30 nov 2026, 01:11 UTC, desde Cloud Shell. Origen de las pruebas
internas: `vm-mdc-dev-01` (10.10.1.3); destino: `vm-mdc-dev-02` (10.10.1.2).
**15 cumplen, 0 no cumplen, 0 sin verificar.**

| ID | Prueba | Esperado | Resultado | Detalle |
| --- | --- | --- | --- | --- |
| C01 | SSH a `vm-mdc-dev-01` por IAP | Permitido | ✅ Cumple | Sesión abierta con `--tunnel-through-iap` |
| C02 | `ping` 01 → 02 | Permitido | ✅ Cumple | Responde |
| C03 | TCP 5201 entre VMs | Permitido | ✅ Cumple | El paquete llega (`rechazado`: no había `iperf3` escuchando) |
| C04 | Salida a internet sin IP pública | Permitido | ✅ Cumple | HTTP 204 por Cloud NAT |
| C05 | Cloud SQL por IP privada (10.159.192.3:5432) | Permitido | ✅ Cumple | Conecta |
| C06 | SSH entre VMs por la red interna | Bloqueado | ✅ Cumple | Sin respuesta en 5 s |
| C07 | TCP 8080 entre VMs | Bloqueado | ✅ Cumple | Sin respuesta en 5 s |
| C08 | Entrada desde internet a las VMs | Bloqueado | ✅ Cumple | Ninguna VM tiene IP pública |
| C09 | SSH solo desde el rango de IAP | Bloqueado | ✅ Cumple | `sourceRanges = 35.235.240.0/20` |
| C10 | Ruta por defecto dentro de la VM | Ruta | ✅ Cumple | `default via 10.10.1.1 dev ens4` |
| C11 | Cloud SQL sin IP pública | Bloqueado | ✅ Cumple | `ipv4Enabled = False` |
| C12 | Ruta `0.0.0.0/0` de la VPC | Ruta | ✅ Cumple | Next hop `default-internet-gateway` |
| C13 | Cloud NAT activo | Ruta | ✅ Cumple | `mdc-dev-nat` con una IP de salida asignada |
| C14 | Peering hacia Cloud SQL | Ruta | ✅ Cumple | `servicenetworking-googleapis-com`, `ACTIVE` |
| C15 | El bloqueo de C07 queda en los logs | Registro | ✅ Cumple | Regla `mdc-dev-denegar-ingreso`, a los 14 s del intento |

Lectura: el firewall se comporta como está escrito. Lo único que entra a las
VMs desde fuera es SSH por IAP; entre ellas solo pasan ICMP, 443 y 5201; la
salida va por NAT sin exponer IP pública, y Cloud SQL solo es alcanzable por
el peering privado. Cada rechazo queda registrado.
