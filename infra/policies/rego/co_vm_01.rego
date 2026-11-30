# CO-VM-01 — Instancia expuesta o con cuenta por defecto.
#
# Una VM con IP externa queda expuesta a internet y depende por completo del
# firewall para no ser alcanzable. El acceso debe ser por Identity-Aware Proxy
# y la salida por Cloud NAT. Una plantilla de instancias es la misma VM antes
# de crearse: cada grupo administrado que la use hereda su exposición, así que
# se revisa igual.
package main

import data.lib

tipos_vm := {
	"google_compute_instance": "la instancia",
	"google_compute_instance_template": "la plantilla de instancias",
}

deny contains msg if {
	some tipo, descripcion in tipos_vm
	some instancia in lib.recursos_afectados(input, tipo)
	despues := instancia.change.after

	some interfaz in despues.network_interface
	count(object.get(interfaz, "access_config", [])) > 0

	msg := sprintf(
		"CO-VM-01: %s '%s' tiene IP pública. Quita el bloque access_config y usa IAP para el acceso.",
		[descripcion, instancia.address],
	)
}

# La cuenta por defecto de Compute Engine trae rol de editor sobre el proyecto
# entero: una instancia comprometida se convierte en control del proyecto.
deny contains msg if {
	some tipo, descripcion in tipos_vm
	some instancia in lib.recursos_afectados(input, tipo)

	some i, cuenta in instancia.change.after.service_account
	cuenta_por_defecto(instancia, i, cuenta)

	msg := sprintf(
		"CO-VM-01: %s '%s' usa la cuenta de servicio por defecto de Compute, que tiene rol de editor. Asigna una cuenta con permisos acotados.",
		[descripcion, instancia.address],
	)
}

cuenta_por_defecto(_, _, cuenta) if {
	endswith(cuenta.email, "-compute@developer.gserviceaccount.com")
}

# Un bloque service_account con scopes pero sin email no deja la VM sin cuenta:
# GCP le asigna la por defecto. Un email que se conoce hasta aplicar (la salida
# de otro módulo) no es este caso: llega vacío al plan pero sí está declarado.
cuenta_por_defecto(instancia, i, cuenta) if {
	object.get(cuenta, "email", null) in {null, ""}
	not email_desconocido(instancia, i)
}

email_desconocido(instancia, i) if {
	instancia.change.after_unknown.service_account[i].email == true
}
