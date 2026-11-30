# CO-IAM-01 — Permisos de IAM excesivos.
#
# Un rol amplio a nivel de proyecto anula la segmentación de permisos: da lo
# mismo cuánto se acoten los demás accesos si una cuenta puede hacer todo. El
# módulo iam ya rechaza estos roles, pero la política cubre el caso de un
# recurso declarado fuera de un módulo aprobado.
package main

import data.lib

# Roles que conceden control amplio sobre el proyecto o permiten escalar
# privilegios hasta obtenerlo.
roles_excesivos := {
	"roles/owner",
	"roles/editor",
	"roles/iam.securityAdmin",
	"roles/iam.serviceAccountTokenCreator",
	"roles/resourcemanager.projectIamAdmin",
	# Conceden en bloque permisos de permisos_excesivos.
	"roles/iam.roleAdmin",
	"roles/iam.serviceAccountUser",
	"roles/iam.serviceAccountKeyAdmin",
	"roles/iam.workloadIdentityPoolAdmin",
}

# Los permisos sueltos que hacen excesivos a esos roles. Sin esta lista, un rol
# personalizado los concedería sin que ningún rol amplio aparezca en el plan.
# Aparte se rechaza cualquier *.setIamPolicy. Es la misma lista que
# permisos_prohibidos en infra/modules/iam/variables.tf, donde se explica cada
# ruta; co_iam_01_test.rego comprueba que no se separen.
permisos_excesivos := {
	"iam.serviceAccounts.actAs",
	"iam.serviceAccounts.getAccessToken",
	"iam.serviceAccounts.getOpenIdToken",
	"iam.serviceAccounts.implicitDelegation",
	"iam.serviceAccounts.signBlob",
	"iam.serviceAccounts.signJwt",
	"iam.serviceAccountKeys.create",
	"iam.roles.create",
	"iam.roles.update",
	"iam.roles.undelete",
	"iam.workloadIdentityPoolProviders.create",
	"iam.workloadIdentityPoolProviders.update",
	"deploymentmanager.deployments.create",
	"cloudbuild.builds.create",
	"storage.hmacKeys.create",
	"compute.instances.setMetadata",
	"compute.projects.setCommonInstanceMetadata",
}

permiso_excesivo(permiso) if permiso in permisos_excesivos

permiso_excesivo(permiso) if endswith(permiso, ".setIamPolicy")

tipos_iam_proyecto := {
	"google_project_iam_member",
	"google_project_iam_binding",
}

deny contains msg if {
	some tipo in tipos_iam_proyecto
	some asignacion in lib.recursos_afectados(input, tipo)
	despues := asignacion.change.after
	despues.role in roles_excesivos

	msg := sprintf(
		"CO-IAM-01: '%s' concede el rol %s a nivel de proyecto. Usa un rol acotado al recurso que la cuenta necesita.",
		[asignacion.address, despues.role],
	)
}

# Una política de IAM completa a nivel de proyecto es aún peor: es autoritativa
# y reemplaza todo lo que haya, incluidos los agentes de servicio de GCP.
deny contains msg if {
	some politica in lib.recursos_afectados(input, "google_project_iam_policy")

	msg := sprintf(
		"CO-IAM-01: '%s' reemplaza la política de IAM completa del proyecto. Usa google_project_iam_member para añadir permisos sin borrar los existentes.",
		[politica.address],
	)
}

deny contains msg if {
	some rol in lib.recursos_afectados(input, "google_project_iam_custom_role")
	some permiso in rol.change.after.permissions
	permiso_excesivo(permiso)

	msg := sprintf(
		"CO-IAM-01: '%s' crea un rol personalizado con el permiso %s, que permite escalar privilegios. Deja en el rol solo los permisos que la cuenta usa.",
		[rol.address, permiso],
	)
}

# Si los permisos no se conocen al planear, no se pueden revisar: se bloquea en
# vez de dejarlo pasar.
deny contains msg if {
	some rol in lib.recursos_afectados(input, "google_project_iam_custom_role")
	rol.change.after_unknown.permissions == true

	msg := sprintf(
		"CO-IAM-01: '%s' crea un rol personalizado cuyos permisos no se conocen hasta aplicar. Escribe la lista de permisos de forma literal.",
		[rol.address],
	)
}

# Un rol personalizado se revisa donde se define. Asignar uno que este plan no
# define (creado a mano o en otro Terraform) se saltaría esa revisión.
rol_definido_en_el_plan(ruta) if {
	some rc in input.resource_changes
	rc.type == "google_project_iam_custom_role"
	rc.change.after != null
	ruta == sprintf("projects/%s/roles/%s", [rc.change.after.project, rc.change.after.role_id])
}

deny contains msg if {
	some tipo in tipos_iam_proyecto
	some asignacion in lib.recursos_afectados(input, tipo)
	rol := asignacion.change.after.role
	startswith(rol, "projects/")
	not rol_definido_en_el_plan(rol)

	msg := sprintf(
		"CO-IAM-01: '%s' asigna el rol personalizado %s, que este código no define y por eso nadie revisó sus permisos. Decláralo con google_project_iam_custom_role.",
		[asignacion.address, rol],
	)
}

# Acceso público: allUsers es cualquiera en internet y allAuthenticatedUsers
# cualquiera con una cuenta de Google, de cualquier organización. Se revisa en
# toda asignación google_*_iam_member y google_*_iam_binding, no solo las de
# proyecto: un bucket, un secreto o una llave públicos exponen sus datos igual.
principales_publicos := {"allUsers", "allAuthenticatedUsers"}

patron_iam_asignacion := `^google_.+_iam_(member|binding)$`

# Excepciones deliberadas, por tipo y rol. Invocar los servicios de Cloud Run
# de dev es público a propósito: la API y el frontend los llama el navegador y
# el acceso lo controla el login de la API (decisión 20 en docs/decisiones.md).
# El rol run.invoker solo permite llamar al servicio, no leer ni cambiar nada
# de él. Cuando la decisión cambie, se quita de aquí.
excepciones_publicas := {
	{"tipo": "google_cloud_run_v2_service_iam_member", "rol": "roles/run.invoker"},
}

# Los principales de una asignación: _member trae uno, _binding una lista.
miembros(despues) := {m | some m in object.get(despues, "members", [])} | {m |
	m := despues.member
	is_string(m)
}

deny contains msg if {
	some asignacion in lib.recursos_afectados_por_patron(input, patron_iam_asignacion)
	despues := asignacion.change.after
	some miembro in miembros(despues)
	miembro in principales_publicos
	not {"tipo": asignacion.type, "rol": despues.role} in excepciones_publicas

	msg := sprintf(
		"CO-IAM-01: '%s' concede el rol %s a %s, es decir, a cualquiera. Asigna el rol a las cuentas que lo necesitan.",
		[asignacion.address, despues.role, miembro],
	)
}

# Sobre una cuenta de servicio, estos roles permiten actuar como ella: quien
# los recibe obtiene todos los permisos de la cuenta. Dárselos a una persona o a
# una cuenta concreta es el uso normal (el agente y el pipeline lo hacen); a un
# dominio entero o a un conjunto de identidades federadas, no. El caso público
# ya lo rechaza la regla anterior.
roles_de_suplantacion := {
	"roles/owner",
	"roles/editor",
	"roles/iam.serviceAccountTokenCreator",
	"roles/iam.serviceAccountUser",
	"roles/iam.serviceAccountKeyAdmin",
}

tipos_iam_cuenta_servicio := {
	"google_service_account_iam_member",
	"google_service_account_iam_binding",
}

principal_amplio(miembro) if startswith(miembro, "domain:")

principal_amplio(miembro) if startswith(miembro, "principalSet:")

deny contains msg if {
	some tipo in tipos_iam_cuenta_servicio
	some asignacion in lib.recursos_afectados(input, tipo)
	despues := asignacion.change.after
	despues.role in roles_de_suplantacion
	some miembro in miembros(despues)
	principal_amplio(miembro)

	msg := sprintf(
		"CO-IAM-01: '%s' permite a %s actuar como la cuenta de servicio con el rol %s. Concédelo a las identidades concretas que lo necesitan.",
		[asignacion.address, miembro, despues.role],
	)
}
