# Utilidades compartidas por las políticas.
#
# Conftest evalúa el JSON que produce `terraform show -json plan.out`. Los
# cambios propuestos viven en `resource_changes`; cada entrada trae el tipo de
# recurso, su dirección y el estado resultante en `change.after`.
package lib

# Recursos que el plan va a crear o modificar. Se excluyen los que solo se
# destruyen: un recurso que desaparece no puede violar un control.
recursos_afectados(entrada, tipo) := [rc |
	some rc in entrada.resource_changes
	rc.type == tipo
	rc.change.after != null
	acciones_relevantes(rc.change.actions)
]

acciones_relevantes(acciones) if "create" in acciones

acciones_relevantes(acciones) if "update" in acciones

# Una regla de firewall de entrada. `direction` es opcional y GCP crea la regla
# como INGRESS si no se declara; en el plan, un valor que no se declaró no
# aparece en `after`. Exigir "INGRESS" literal dejaba pasar esas reglas.
de_entrada(despues) if despues.direction == "INGRESS"

de_entrada(despues) if not despues.direction

# Los orígenes que la regla acepta de verdad. Sin source_ranges, source_tags ni
# source_service_accounts, GCP usa 0.0.0.0/0: omitirlos abre la regla a todo
# internet, así que se evalúa como si lo dijera.
origenes(despues) := despues.source_ranges if {
	count(object.get(despues, "source_ranges", [])) > 0
}

origenes(despues) := ["0.0.0.0/0"] if {
	count(object.get(despues, "source_ranges", [])) == 0
	count(object.get(despues, "source_tags", [])) == 0
	count(object.get(despues, "source_service_accounts", [])) == 0
}

# Un origen abierto a internet. No basta con comparar contra 0.0.0.0/0:
# 0.0.0.0/1 + 128.0.0.0/1 cubren lo mismo en dos reglas, y 0.0.0.0/9 son
# ocho millones de direcciones públicas aunque sea más angosto que un /8. Se considera abierto
# cualquier bloque IPv4 de /16 o más amplio (65 536 direcciones o más), y en
# IPv6 de /32 o más amplio, salvo los rangos que no son alcanzables desde
# internet. El rango de IAP (35.235.240.0/20) es más angosto y queda fuera.
abierto_a_internet(rango) if {
	not contains(rango, ":")
	prefijo(rango) <= 16
	not dentro_de_alguno(rango, rangos_privados_ipv4)
}

abierto_a_internet(rango) if {
	contains(rango, ":")
	prefijo(rango) <= 32
	not net.cidr_contains("fc00::/7", rango)
}

# RFC 1918 y el espacio compartido de CGNAT (RFC 6598).
rangos_privados_ipv4 := {
	"10.0.0.0/8",
	"172.16.0.0/12",
	"192.168.0.0/16",
	"100.64.0.0/10",
}

dentro_de_alguno(rango, bloques) if {
	some bloque in bloques
	net.cidr_contains(bloque, rango)
}

prefijo(rango) := to_number(split(rango, "/")[1])

# Recursos afectados cuyo tipo cumple una expresión regular, para controles que
# aplican a familias enteras (todos los google_*_iam_member, por ejemplo).
recursos_afectados_por_patron(entrada, patron) := [rc |
	some rc in entrada.resource_changes
	regex.match(patron, rc.type)
	rc.change.after != null
	acciones_relevantes(rc.change.actions)
]

# Un permiso que no declara puertos abre el protocolo completo. En el plan real
# eso NO llega como un campo ausente: `terraform show -json` escribe
# "ports": [] cuando el bloque allow no trae puertos. Preguntar solo
# `not permiso.ports` dejaba pasar justo ese caso, porque una lista vacía sí
# está definida. Se cubren las tres formas: ausente, nula y vacía.
puertos_sin_declarar(permiso) if not permiso.ports

puertos_sin_declarar(permiso) if permiso.ports == null

puertos_sin_declarar(permiso) if count(permiso.ports) == 0
