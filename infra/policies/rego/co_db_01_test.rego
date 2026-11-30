package main

instancia_db01(configuracion_ip) := {"resource_changes": [{
	"address": "google_sql_database_instance.prueba",
	"type": "google_sql_database_instance",
	"change": {
		"actions": ["create"],
		"after": {
			"encryption_key_name": "projects/p/locations/us-central1/keyRings/r/cryptoKeys/k",
			"settings": [{"ip_configuration": [configuracion_ip]}],
		},
	},
}]}

test_rechaza_ip_publica if {
	entrada := instancia_db01({"ipv4_enabled": true})
	count(mensajes_de("CO-DB-01")) == 1 with input as entrada
}

test_permite_ip_privada if {
	entrada := instancia_db01({
		"ipv4_enabled": false,
		"private_network": "projects/p/global/networks/mdc",
	})
	count(mensajes_de("CO-DB-01")) == 0 with input as entrada
}

# Evasiones que la compuerta dejaba pasar (auditoría DEV-41): el proveedor
# enciende la IP pública por omisión.
instancia_db01_ajustes(ajustes) := {"resource_changes": [{
	"address": "google_sql_database_instance.prueba",
	"type": "google_sql_database_instance",
	"change": {
		"actions": ["create"],
		"after": {
			"encryption_key_name": "projects/p/locations/us-central1/keyRings/r/cryptoKeys/k",
			"settings": [ajustes],
		},
	},
}]}

test_rechaza_instancia_sin_bloque_ip_configuration if {
	entrada := instancia_db01_ajustes({"tier": "db-g1-small"})
	count(mensajes_de("CO-DB-01")) == 1 with input as entrada
}

test_rechaza_ip_configuration_vacio if {
	entrada := instancia_db01_ajustes({"tier": "db-g1-small", "ip_configuration": []})
	count(mensajes_de("CO-DB-01")) == 1 with input as entrada
}

test_rechaza_ip_configuration_sin_ipv4_enabled if {
	entrada := instancia_db01({"private_network": "projects/p/global/networks/mdc"})
	count(mensajes_de("CO-DB-01")) == 1 with input as entrada
}

test_rechaza_ipv4_enabled_nulo if {
	entrada := instancia_db01({"ipv4_enabled": null})
	count(mensajes_de("CO-DB-01")) == 1 with input as entrada
}
