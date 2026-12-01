-- Inventario real (DEV-43, fase 3): la foto de los recursos que declara el
-- estado de Terraform de cada ambiente. La manda el pipeline (drift y apply)
-- con una lista de permitidos: dirección, nombre, tipo, módulo, proveedor,
-- ubicación y etiquetas. Nunca atributos del estado.
--
-- Una fila por ambiente y se reemplaza: el inventario es lo que hay ahora. El
-- estado de cumplimiento de cada recurso no se guarda; la API lo deriva de
-- sus etiquetas y de los hallazgos abiertos.

CREATE TYPE origen_inventario AS ENUM ('drift', 'apply', 'manual');

CREATE TABLE inventarios (
  ambiente ambiente PRIMARY KEY,
  origen origen_inventario NOT NULL,
  commit text NOT NULL,
  url text NOT NULL,
  -- Texto: se devuelve tal como la mandó el pipeline.
  tomada_en text NOT NULL,
  recursos jsonb NOT NULL DEFAULT '[]',
  registrada_en timestamptz NOT NULL DEFAULT now(),
  registrada_por text NOT NULL
);
