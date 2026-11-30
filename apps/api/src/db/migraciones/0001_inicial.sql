-- Tablas de la API (DEV-43). Coinciden con src/db/esquema.ts y con lo que
-- guardan los repositorios: hallazgos, excepciones y decisiones del agente.
--
-- El catálogo de controles no está aquí: su fuente de verdad es
-- infra/policies/mappings.yaml, el mismo archivo que evalúa la compuerta. La
-- evidencia tampoco: vive en el bucket con retención, que impide alterarla.
--
-- `orden` conserva el orden de llegada aunque dos filas compartan la misma
-- marca de tiempo; las listas se ordenan por él, igual que en memoria.

CREATE TYPE severidad AS ENUM ('Crítica', 'Alta', 'Media', 'Baja');
CREATE TYPE ambiente AS ENUM ('Dev', 'QA', 'Prod');
CREATE TYPE origen AS ENUM ('Plan', 'Drift', 'Evento', 'Auditoría');
CREATE TYPE estado_hallazgo AS ENUM ('Abierto', 'En remediación', 'Excepción', 'Cerrado');
CREATE TYPE estado_excepcion AS ENUM ('Pendiente', 'Activa', 'Vencida', 'Rechazada', 'Revocada');
CREATE TYPE resultado_compuerta AS ENUM ('conforme', 'bloqueado', 'error');
CREATE TYPE estado_decision AS ENUM ('analizado', 'sin_violaciones', 'sin_analisis', 'error_agente');

CREATE TABLE hallazgos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  orden bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  control text,
  titulo text NOT NULL,
  recurso text NOT NULL,
  severidad severidad NOT NULL,
  ambiente ambiente NOT NULL,
  origen origen NOT NULL,
  estado estado_hallazgo NOT NULL DEFAULT 'Abierto',
  mensaje text NOT NULL,
  detalle jsonb,
  detectado_en timestamptz NOT NULL DEFAULT now(),
  -- Idempotency-Key: un reintento del pipeline no duplica el hallazgo.
  clave_idempotencia text UNIQUE
);
CREATE INDEX hallazgos_por_estado ON hallazgos (estado, severidad);
CREATE INDEX hallazgos_por_control ON hallazgos (control);

-- Los códigos legibles continúan la numeración de los datos de ejemplo.
CREATE SEQUENCE excepciones_codigo START 1048;

CREATE TABLE excepciones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  orden bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  codigo text NOT NULL UNIQUE DEFAULT 'EXC-' || nextval('excepciones_codigo'),
  control text NOT NULL,
  recurso text NOT NULL,
  ambiente ambiente NOT NULL,
  justificacion text NOT NULL,
  solicitada_por text NOT NULL,
  -- El `sub` del token: nadie aprueba lo suyo aunque cambie de nombre.
  solicitante_sujeto text,
  aprobador_solicitado text NOT NULL,
  -- Quién decidió, al aprobar o al rechazar; el estado dice en qué sentido.
  aprobada_por text,
  comentario_decision text,
  decidida_en timestamptz,
  revocada_por text,
  revocada_en timestamptz,
  motivo_revocacion text,
  solicitada_en timestamptz NOT NULL,
  vence_el date NOT NULL,
  -- Lo guardado. «Vencida» se deriva al leer, comparando con vence_el.
  estado_guardado estado_excepcion NOT NULL DEFAULT 'Pendiente',
  plan_remediacion text
);
CREATE INDEX excepciones_por_control ON excepciones (control);

-- Solo se agregan: una decisión registrada no se edita. Si el agente se
-- equivocó, la corrección es otra ejecución y las dos quedan.
CREATE TABLE decisiones (
  id uuid PRIMARY KEY,
  orden bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  ejecucion_id text NOT NULL UNIQUE,
  -- Texto y no timestamptz: se devuelve tal como la mandó el agente.
  fecha text NOT NULL,
  origen origen NOT NULL,
  ambiente ambiente NOT NULL,
  commit text NOT NULL,
  resultado_compuerta resultado_compuerta NOT NULL,
  estado estado_decision NOT NULL,
  resumen text NOT NULL,
  clasificaciones jsonb NOT NULL DEFAULT '[]',
  herramientas_usadas text[] NOT NULL DEFAULT '{}',
  ajustes text[] NOT NULL DEFAULT '{}',
  modelo text,
  version_prompt text NOT NULL,
  hash_entradas text NOT NULL,
  error text,
  registrada_en timestamptz NOT NULL DEFAULT now(),
  registrada_por text NOT NULL
);
CREATE INDEX decisiones_por_estado ON decisiones (estado);
