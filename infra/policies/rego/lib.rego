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
# 0.0.0.0/1 + 128.0.0.0/1 cubren lo mismo en dos reglas. Se considera abierto
# cualquier bloque IPv4 de /8 o más amplio (16 millones de direcciones o más),
# y en IPv6 de /16 o más amplio, salvo los rangos privados, que no son
# alcanzables desde internet.
abierto_a_internet(rango) if {
	not contains(rango, ":")
	prefijo(rango) <= 8
	not net.cidr_contains("10.0.0.0/8", rango)
}

abierto_a_internet(rango) if {
	contains(rango, ":")
	prefijo(rango) <= 16
	not net.cidr_contains("fc00::/7", rango)
}

prefijo(rango) := to_number(split(rango, "/")[1])
