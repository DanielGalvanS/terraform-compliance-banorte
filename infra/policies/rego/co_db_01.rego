# CO-DB-01 — Cloud SQL con dirección IP pública.
#
# Una base de datos alcanzable desde internet expone datos personales aunque
# exija contraseña. El acceso debe ser por IP privada dentro de la VPC.
package main

import data.lib

# El proveedor crea la instancia con ipv4_enabled = true si no se dice otra
# cosa: omitir el bloque ip_configuration, o el atributo dentro de él, deja la
# IP pública encendida. Por eso se exige el false explícito en vez de buscar el
# true: buscar el true dejaba pasar justo la instancia que no declara nada.
deny contains msg if {
	some instancia in lib.recursos_afectados(input, "google_sql_database_instance")
	some ajustes in instancia.change.after.settings
	not ipv4_deshabilitada(ajustes)

	msg := sprintf(
		"CO-DB-01: la instancia '%s' tiene IP pública habilitada. Usa ipv4_enabled = false con private_network.",
		[instancia.address],
	)
}

ipv4_deshabilitada(ajustes) if {
	some configuracion in ajustes.ip_configuration
	configuracion.ipv4_enabled == false
}
