# FarmaRadar · Farmacorp vs Farmacias Chávez (Cochabamba)

Proyecto integrador de Big Data Analytics. Autora: Amira Roman.

Compara precios de catálogo web de medicamentos y productos de mamá y bebé, aplica un modelo
entrenado en Colab y publica un dashboard en GitHub Pages.

- **Dashboard:** `https://USUARIO.github.io/REPOSITORIO/`
- **Informe de Evidently:** `https://USUARIO.github.io/REPOSITORIO/evidently.html` (desde la actualización)

## Estructura

| Carpeta | Contenido |
|---|---|
| `datos/referencia` | 4 JSON originales de la captura inicial |
| `datos/lote` | 4 JSON del lote que se publica |
| `modelo` | Modelo, transformaciones y salidas de Colab |
| `src` | Validador, preparación, procesamiento y monitoreo |
| `tests` | Pruebas del validador |
| `sitio` | Dashboard (HTML, CSS, JavaScript, Chart.js) |

Los archivos de datos conservan el nombre de Apify: `fuente_categoria_AAAA-MM-DD_hh-mm-ss-ms.json`,
con fuente `chavez` o `farmacorp` y categoría `medicamentos`, `mama-bebe` o `mamas-bebes`.

## Instalar y reproducir

Requiere Python 3.12.

```bash
python src/versiones.py > versiones.txt
pip install -r requirements.txt -r versiones.txt
pytest -q
python src/validar.py datos/lote
python src/procesar.py
python -m http.server -d _sitio     # abrir http://localhost:8000
```

## Reglas del validador

Se aplican antes de limpiar: 4 archivos (2 tiendas x 2 categorías) de una misma fecha; al menos 10
registros por archivo; precio numérico mayor que 0 y hasta 10 000; moneda vacía o BOB; nombre no
vacío; URL https del dominio de la tienda. Si algo falla, CI falla, CD se omite y Pages conserva la
última versión válida.

## Escenarios de prueba

| Escenario | Cambio | Esperado | Observado | CI / CD | Commit en Pages | Enlace a Actions |
|---|---|---|---|---|---|---|
| 1. Publicación inicial | Lote = captura inicial | Se publica | | | | |
| 2. Actualización válida | Lote = captura posterior | Indicadores nuevos y Evidently | | | | |
| 3. Error controlado | Un precio = -5 | CI falla, CD omitido | | | | |
| 4. Recuperación | Se restaura el precio | Se publica de nuevo | | | | |

## Límites

Precios de catálogo web en una fecha. No miden ventas, demanda, inventario real ni rentabilidad.
SHAP describe el modelo, no causas. Proyecto sin afiliación con las tiendas.
