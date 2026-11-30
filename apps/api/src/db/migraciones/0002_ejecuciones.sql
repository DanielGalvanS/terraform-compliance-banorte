-- Corridas del pipeline (DEV-43, fase 2): plan con veredicto, apply,
-- despliegue y drift. Es el historial que consulta un auditor sin ir a
-- GitHub. Quién aprobó un apply o un despliegue queda en la misma fila: la
-- aprobación es un dato de la corrida, no una tabla aparte.
--
-- Solo se agregan. El pipeline manda cada corrida una vez; si reintenta,
-- `clave` evita el duplicado.

CREATE TYPE tipo_ejecucion AS ENUM ('plan', 'apply', 'despliegue', 'drift');
CREATE TYPE resultado_ejecucion AS ENUM (
  'conforme', 'bloqueado', 'error', 'aplicado', 'desplegado',
  'fallido', 'rechazado', 'cancelado', 'sin_drift', 'drift'
);

CREATE TABLE ejecuciones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  orden bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  clave text NOT NULL UNIQUE,
  tipo tipo_ejecucion NOT NULL,
  ambiente ambiente NOT NULL,
  resultado resultado_ejecucion NOT NULL,
  commit text NOT NULL,
  pull_request integer,
  lanzada_por text NOT NULL,
  aprobada_por text,
  comentario_aprobacion text,
  huella_plan text,
  violaciones integer NOT NULL DEFAULT 0,
  recursos text[] NOT NULL DEFAULT '{}',
  url text NOT NULL,
  -- Texto: se devuelve tal como la mandó el pipeline.
  fecha text NOT NULL,
  registrada_en timestamptz NOT NULL DEFAULT now(),
  registrada_por text NOT NULL
);
CREATE INDEX ejecuciones_por_tipo ON ejecuciones (tipo, resultado);
CREATE INDEX ejecuciones_por_pr ON ejecuciones (pull_request);
