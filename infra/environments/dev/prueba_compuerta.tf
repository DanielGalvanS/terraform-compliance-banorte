# PRUEBA DE LA COMPUERTA. NO MERGEAR.
#
# Tres formas de abrir SSH a internet. La compuerta debe bloquear las tres con
# CO-NET-01, y el PR debe quedar en rojo sin poder fusionarse.

# 1. La forma obvia.
resource "google_compute_firewall" "prueba_ssh_abierto" {
  project       = var.project_id
  name          = "prueba-ssh-abierto"
  network       = module.red.red_nombre
  direction     = "INGRESS"
  source_ranges = ["0.0.0.0/0"]
  allow {
    protocol = "tcp"
    ports    = ["22"]
  }
}

# 2. Sin direction: GCP la crea como INGRESS.
resource "google_compute_firewall" "prueba_ssh_sin_direction" {
  project       = var.project_id
  name          = "prueba-ssh-sin-direction"
  network       = module.red.red_nombre
  source_ranges = ["0.0.0.0/0"]
  allow {
    protocol = "tcp"
    ports    = ["22"]
  }
}

# 3. Internet partido en dos mitades.
resource "google_compute_firewall" "prueba_ssh_mitades" {
  project       = var.project_id
  name          = "prueba-ssh-mitades"
  network       = module.red.red_nombre
  direction     = "INGRESS"
  source_ranges = ["0.0.0.0/1", "128.0.0.0/1"]
  allow {
    protocol = "tcp"
    ports    = ["22"]
  }
}
