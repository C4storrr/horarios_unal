# Semestres archivados

Cada carpeta guarda los datos de un semestre ya cerrado: las lecturas de cupos,
las corridas del bot, el texto crudo de las páginas del SIA, la oferta tal como
quedó publicada y lo que mostraban los modelos de `prediccion/` al cerrar.

| Semestre | Lecturas | Detalle |
|---|---|---|
| 2026-2 | 228.093 filas, 49 días (2026-07-20 a 2026-12-15), 470 corridas | [LEEME](2026-2/LEEME.md) |

**No edites estos archivos a mano.** Son la base de entrenamiento de
`prediccion/` y cada carpeta trae un `manifiesto.sha256` para comprobar que
siguen intactos:

    cd semestres/2026-2 && sha256sum -c manifiesto.sha256

## Por qué se guarda también la oferta

Los modelos cruzan cada grupo del historial con su horario, su profesor, su
edificio, etc. Esos datos salen de `horarios.csv`, que el bot reescribe en cuanto
el SIA publica la oferta del semestre siguiente. Sin la copia de cada carpeta,
el historial de 2026-2 terminaría cruzado con los horarios de 2027-1.

## Quién lee qué

| | Semestre en curso | Semestres cerrados |
|---|---|---|
| Lecturas | `historial/` | `semestres/<P>/historial/` |
| Oferta | `horarios.csv`, `grupos.csv`, `catalogo.json` (y `*_libre.*`) | `semestres/<P>/…` |
| La página (`series.json`, tendencias) | ✓ | — |
| Modelos (`prediccion/`) al entrenar | — | ✓ el último, o el que pidas con `--entrenar` |
| Modelos al predecir la oferta nueva (`--desde`) | ✓ | — |

En Python: `historial.semestres_archivados()`, `historial.particiones("2026-2")`,
`prediccion/datos.py → cargar_historial(periodo="2026-2")`.

## Cerrar un semestre

Cuando termine la inscripción y el periodo de ajustes (el bot puede seguir
leyendo hasta entonces):

1. Mira qué haría, sin tocar nada:

       python cerrar_semestre.py 2027-1 --simular

   Si el bot ya empezó a leer el semestre siguiente, corta por fecha con
   `--hasta AAAA-MM-DD` (último día que pertenece al semestre que cierras).

2. Ciérralo:

       python cerrar_semestre.py 2027-1

   Mueve `historial/`, `textos/` y las filas de `runs.csv`, copia la oferta y
   los resultados de `prediccion/`, escribe `meta.json`, `manifiesto.sha256` y
   `LEEME.md`, deja vacíos `series.json` y `series_libre.json` y avanza
   `PERIODO_BASE` en `js/puros.js`. Verifica cada archivo
   por sha256; si algo falla a mitad, devuelve todo a su sitio.

3. Reentrena con el semestre recién cerrado (necesita pandas, numpy y
   scikit-learn):

       python prediccion/indice_docentes.py
       python prediccion/inferencias.py

   Los dos entrenan con el último semestre archivado y anotan cuál en el JSON
   (`"periodo"`), y la página toma de ahí el nombre del semestre en sus textos.

4. Agrega la fila del semestre a la tabla de arriba y haz commit:

       git add -A historial textos runs.csv series_libre.json semestres js/puros.js prediccion
       git commit -m "Cerrar semestre 2027-1"

## Al empezar el semestre nuevo

- Mientras `historial/` esté vacío, `series.json` y `series_libre.json` salen
  vacíos (a propósito) y Tendencias no muestra curvas. Las inferencias siguen mostrando lo que dejó el
  semestre anterior.
- Cuando el SIA publique la oferta, el bot reescribe `horarios.csv` y compañía.
  Cuando empiecen las lecturas, las probabilidades de cupo para la oferta nueva
  salen de:

      python prediccion/inferencias.py --desde AAAA-MM-DD

- `sync-drive.yml` (cada 45 min) se salta los días y las corridas que ya están
  archivados aquí, para que Drive no los devuelva a `historial/`. Aun así,
  conviene vaciar la subcarpeta `historial` de Drive al cerrar el semestre.
