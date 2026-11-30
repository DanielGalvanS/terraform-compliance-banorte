# Documentación

| Documento | Qué responde |
| --- | --- |
| [arquitectura.md](arquitectura.md) | Qué hace el sistema y de qué se compone |
| [decisiones.md](decisiones.md) | Por qué está hecho así y qué pasaría si se cambiara |
| [compuerta.md](compuerta.md) | Cómo se bloquea un cambio y qué falta configurar en GitHub |
| [runbook.md](runbook.md) | Qué hacer ante drift, una compuerta en error, una falla del agente, un break-glass o una credencial que rotar |
| [despliegue.md](despliegue.md) | Cómo levantarlo desde cero y cómo destruirlo |
| [costos.md](costos.md) | Cuándo se enciende dev, qué cuesta y qué hacer con cada aviso del presupuesto |
| [casos-de-prueba.md](casos-de-prueba.md) | Dónde se demuestra cada caso del reto |
| [rendimiento.md](rendimiento.md) | Cómo se miden las pruebas y sus resultados |
| [conectividad.md](conectividad.md) | Qué tráfico pasa, cuál se bloquea y cómo se comprueba |

La documentación de cada módulo de Terraform vive junto a su código, en
`infra/modules/<nombre>/README.md`.
