package main

# Fábrica de un cambio de firewall, para que cada prueba declare solo lo que
# está ejercitando.
regla_net01(origen, permisos) := {"resource_changes": [{
	"address": "google_compute_firewall.prueba",
	"type": "google_compute_firewall",
	"change": {
		"actions": ["create"],
		"after": {
			"direction": "INGRESS",
			"source_ranges": [origen],
			"allow": permisos,
		},
	},
}]}

test_rechaza_ssh_desde_internet if {
	entrada := regla_net01("0.0.0.0/0", [{"protocol": "tcp", "ports": ["22"]}])
	count(mensajes_de("CO-NET-01")) == 1 with input as entrada
}

test_rechaza_rdp_desde_internet if {
	entrada := regla_net01("0.0.0.0/0", [{"protocol": "tcp", "ports": ["3389"]}])
	count(mensajes_de("CO-NET-01")) == 1 with input as entrada
}

# Un rango 20-25 incluye el 22 aunque no lo nombre.
test_rechaza_rango_que_cubre_ssh if {
	entrada := regla_net01("0.0.0.0/0", [{"protocol": "tcp", "ports": ["20-25"]}])
	count(mensajes_de("CO-NET-01")) == 1 with input as entrada
}

test_permite_ssh_desde_iap if {
	entrada := regla_net01("35.235.240.0/20", [{"protocol": "tcp", "ports": ["22"]}])
	count(mensajes_de("CO-NET-01")) == 0 with input as entrada
}

# El 443 abierto a internet es una decisión de producto, no un hallazgo de este
# control: CO-NET-01 solo vigila administración remota.
test_permite_https_desde_internet if {
	entrada := regla_net01("0.0.0.0/0", [{"protocol": "tcp", "ports": ["443"]}])
	count(mensajes_de("CO-NET-01")) == 0 with input as entrada
}

# ICMP no tiene puertos: la regla se bloquea igual, pero por CO-NET-02 y con su
# motivo verdadero. Antes CO-NET-01 afirmaba que exponía el 22 y el 3389.
test_icmp_no_se_reporta_como_administracion_remota if {
	entrada := regla_net01("0.0.0.0/0", [{"protocol": "icmp"}])
	count(mensajes_de("CO-NET-01")) == 0 with input as entrada
}

# Lo anterior no debe aflojar la compuerta: ICMP abierto a internet sigue
# rechazado, y aquí se deja escrito de quién es el trabajo.
test_icmp_desde_internet_lo_rechaza_net02 if {
	entrada := regla_net01("0.0.0.0/0", [{"protocol": "icmp"}])
	count(mensajes_de("CO-NET-02")) == 1 with input as entrada
}

# El protocolo escrito por número vale igual que por nombre.
test_icmp_por_numero_tampoco_es_administracion_remota if {
	entrada := regla_net01("0.0.0.0/0", [{"protocol": "1"}])
	count(mensajes_de("CO-NET-01")) == 0 with input as entrada
}

# La red de seguridad del arreglo: TCP sin puertos sí abre el 22 y el 3389, y
# debe seguir rechazándose. Es lo que se rompería al excluir protocolos de más.
test_rechaza_tcp_sin_puertos_desde_internet if {
	entrada := regla_net01("0.0.0.0/0", [{"protocol": "tcp"}])
	count(mensajes_de("CO-NET-01")) == 2 with input as entrada
}

# Un protocolo que la lista no reconoce se trata como si tuviera puertos: ante
# la duda, el control avisa. Con una lista de protocolos permitidos en vez de
# una de excepciones, este caso pasaría inadvertido.
test_protocolo_desconocido_sigue_avisando if {
	entrada := regla_net01("0.0.0.0/0", [{"protocol": "6"}])
	count(mensajes_de("CO-NET-01")) == 2 with input as entrada
}

# Evasiones que la compuerta dejaba pasar (revisión del 29 nov).

# Sin `direction`, GCP crea la regla como INGRESS.
test_rechaza_ssh_sin_direction if {
	entrada := {"resource_changes": [{
		"address": "google_compute_firewall.sin_direction",
		"type": "google_compute_firewall",
		"change": {
			"actions": ["create"],
			"after": {"source_ranges": ["0.0.0.0/0"], "allow": [{"protocol": "tcp", "ports": ["22"]}]},
		},
	}]}
	count(mensajes_de("CO-NET-01")) == 1 with input as entrada
}

# Sin ningún origen, GCP usa 0.0.0.0/0.
test_rechaza_ssh_sin_origen if {
	entrada := {"resource_changes": [{
		"address": "google_compute_firewall.sin_origen",
		"type": "google_compute_firewall",
		"change": {
			"actions": ["create"],
			"after": {"direction": "INGRESS", "allow": [{"protocol": "tcp", "ports": ["22"]}]},
		},
	}]}
	count(mensajes_de("CO-NET-01")) == 1 with input as entrada
}

# Con source_tags, el origen son otras VMs de la red, no internet.
test_permite_ssh_desde_etiquetas if {
	entrada := {"resource_changes": [{
		"address": "google_compute_firewall.por_etiqueta",
		"type": "google_compute_firewall",
		"change": {
			"actions": ["create"],
			"after": {"direction": "INGRESS", "source_tags": ["bastion"], "allow": [{"protocol": "tcp", "ports": ["22"]}]},
		},
	}]}
	count(mensajes_de("CO-NET-01")) == 0 with input as entrada
}

# Las dos mitades de internet cubren lo mismo que 0.0.0.0/0.
test_rechaza_ssh_desde_mitades_de_internet if {
	entrada := regla_net01("0.0.0.0/1", [{"protocol": "tcp", "ports": ["22"]}])
	count(mensajes_de("CO-NET-01")) == 1 with input as entrada
}

test_rechaza_ssh_desde_bloque_publico_amplio if {
	entrada := regla_net01("35.0.0.0/8", [{"protocol": "tcp", "ports": ["22"]}])
	count(mensajes_de("CO-NET-01")) == 1 with input as entrada
}

test_rechaza_ssh_desde_ipv6_amplio if {
	entrada := regla_net01("2000::/3", [{"protocol": "tcp", "ports": ["22"]}])
	count(mensajes_de("CO-NET-01")) == 1 with input as entrada
}

# Un rango privado amplio no es internet.
test_permite_ssh_desde_red_privada if {
	entrada := regla_net01("10.0.0.0/8", [{"protocol": "tcp", "ports": ["22"]}])
	count(mensajes_de("CO-NET-01")) == 0 with input as entrada
}

# Una regla de salida no expone nada.
test_permite_salida_al_22 if {
	entrada := {"resource_changes": [{
		"address": "google_compute_firewall.salida",
		"type": "google_compute_firewall",
		"change": {
			"actions": ["create"],
			"after": {"direction": "EGRESS", "destination_ranges": ["0.0.0.0/0"], "allow": [{"protocol": "tcp", "ports": ["22"]}]},
		},
	}]}
	count(mensajes_de("CO-NET-01")) == 0 with input as entrada
}
