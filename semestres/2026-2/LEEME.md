# Semestre 2026-2

Datos archivados el 2026-12-26 con `python cerrar_semestre.py 2026-2`.
**No los edites a mano**: son la base de entrenamiento de los modelos de
`prediccion/` y su integridad se puede comprobar con

    sha256sum -c manifiesto.sha256

## Qué hay

| Archivo | Qué es |
|---|---|
| `historial/AAAA-MM-DD.csv` | Lecturas de cupos del SIA, un archivo por día (hora de Bogotá). 49 días, del 2026-07-20 al 2026-12-15: 228,093 filas, 506 corridas, 800 grupos de 247 asignaturas. |
| `runs.csv` | Una fila por corrida del bot: si leyó todo, qué falló, cuántas páginas. Se cruza con `historial/` por `run_id`. |
| `textos/run-*.jsonl.gz` | Texto crudo de las páginas del SIA. Los usa `tests/test_parser.py` como pruebas de regresión del parser. |
| `horarios.csv`, `grupos.csv`, `catalogo.json` | La oferta del plan tal como quedó publicada al cerrar el semestre. Los modelos cruzan el historial con estos horarios (profesor, franja, edificio…). |
| `*_libre.*` | Lo mismo para las electivas de libre elección. |
| `prediccion/` | Lo que publicaba `prediccion/` al cerrar el semestre (índice por docente, inferencias, validaciones): lo que veía la gente en la página. Se calculó con los datos de 2026-2 que había entonces (las inferencias, el 2026-12-15 a la 01:03), así que difiere un poco de los modelos con el semestre completo, que se rehacen con los comandos de abajo. |
| `meta.json` | Resumen en máquina de todo lo anterior. |

Apertura de inscripciones detectada en los datos: 2026-08-24T06:52:24-05:00.

## Cómo se usa

Los scripts de `prediccion/` entrenan por defecto con el **último** semestre
archivado. Para fijar otro:

    python prediccion/inferencias.py --entrenar 2026-2
    python prediccion/indice_docentes.py --entrenar 2026-2

Para compactar estas lecturas en un `series.json` (el formato que lee la
página) dentro de esta carpeta, desde la raíz del repo:

    python -c "import historial, sia_scraper as s; historial.CARPETA = historial.carpeta_semestre('2026-2'); s.OUTPUT_SERIES = historial.SEMESTRES / '2026-2' / 'series.json'; s.generar_series_json()"
