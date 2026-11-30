package main

instancia_vm(despues) := {"resource_changes": [{
	"address": "google_compute_instance.prueba",
	"type": "google_compute_instance",
	"change": {"actions": ["create"], "after": despues},
}]}

cuenta_propia := [{"email": "app-pruebas@mdc-dev.iam.gserviceaccount.com"}]

test_rechaza_ip_publica if {
	entrada := instancia_vm({
		"name": "vm-01",
		"network_interface": [{"subnetwork": "privada", "access_config": [{"nat_ip": null}]}],
		"service_account": cuenta_propia,
	})
	count(mensajes_de("CO-VM-01")) == 1 with input as entrada
}

test_rechaza_cuenta_por_defecto if {
	entrada := instancia_vm({
		"name": "vm-01",
		"network_interface": [{"subnetwork": "privada", "access_config": []}],
		"service_account": [{"email": "123456789-compute@developer.gserviceaccount.com"}],
	})
	count(mensajes_de("CO-VM-01")) == 1 with input as entrada
}

test_permite_instancia_privada if {
	entrada := instancia_vm({
		"name": "vm-01",
		"network_interface": [{"subnetwork": "privada", "access_config": []}],
		"service_account": cuenta_propia,
	})
	count(mensajes_de("CO-VM-01")) == 0 with input as entrada
}

test_permite_instancia_sin_cuenta_declarada if {
	entrada := instancia_vm({
		"name": "vm-01",
		"network_interface": [{"subnetwork": "privada", "access_config": []}],
		"service_account": [],
	})
	count(mensajes_de("CO-VM-01")) == 0 with input as entrada
}

# Evasiones que la compuerta dejaba pasar (auditoría DEV-41).

# Con scopes y sin email, GCP asigna la cuenta por defecto de Compute.
test_rechaza_cuenta_sin_email if {
	entrada := instancia_vm({
		"name": "vm-01",
		"network_interface": [{"subnetwork": "privada", "access_config": []}],
		"service_account": [{"scopes": ["cloud-platform"]}],
	})
	count(mensajes_de("CO-VM-01")) == 1 with input as entrada
}

test_rechaza_cuenta_con_email_nulo if {
	entrada := instancia_vm({
		"name": "vm-01",
		"network_interface": [{"subnetwork": "privada", "access_config": []}],
		"service_account": [{"email": null, "scopes": ["cloud-platform"]}],
	})
	count(mensajes_de("CO-VM-01")) == 1 with input as entrada
}

# El email que sale de otro módulo no se conoce al planear: está declarado, y
# no es la cuenta por defecto. Es como planea infra/modules/compute.
test_permite_email_desconocido_al_planear if {
	entrada := {"resource_changes": [{
		"address": "google_compute_instance.prueba",
		"type": "google_compute_instance",
		"change": {
			"actions": ["create"],
			"after": {
				"network_interface": [{"subnetwork": "privada", "access_config": []}],
				"service_account": [{"scopes": ["cloud-platform"]}],
			},
			"after_unknown": {"service_account": [{"email": true}]},
		},
	}]}
	count(mensajes_de("CO-VM-01")) == 0 with input as entrada
}

plantilla_vm(despues) := {"resource_changes": [{
	"address": "google_compute_instance_template.prueba",
	"type": "google_compute_instance_template",
	"change": {"actions": ["create"], "after": despues},
}]}

test_rechaza_plantilla_con_ip_publica if {
	entrada := plantilla_vm({
		"network_interface": [{"subnetwork": "privada", "access_config": [{"nat_ip": null}]}],
		"service_account": cuenta_propia,
	})
	count(mensajes_de("CO-VM-01")) == 1 with input as entrada
}

test_rechaza_plantilla_con_cuenta_por_defecto if {
	entrada := plantilla_vm({
		"network_interface": [{"subnetwork": "privada", "access_config": []}],
		"service_account": [{"scopes": ["cloud-platform"]}],
	})
	count(mensajes_de("CO-VM-01")) == 1 with input as entrada
}

test_permite_plantilla_privada if {
	entrada := plantilla_vm({
		"network_interface": [{"subnetwork": "privada", "access_config": []}],
		"service_account": cuenta_propia,
	})
	count(mensajes_de("CO-VM-01")) == 0 with input as entrada
}
