# SIP Cobranzas

Página de cobranzas para el servicio de limpieza y mantenimiento de piletas en Rincón (Santa Fe).

`index.html` es la página "Cobranzas Rincón" tal como está publicada en Claude (versión del 21/12/2026). Tiene las pestañas Hoy, Pagos, Gastos, Balance, Rentabilidad y Clientes.

## Datos

El repositorio tiene solo el código de la página. Los datos de los clientes (nombres, teléfonos, pagos y deudas) no están acá: la página los lee de la base de datos del artefacto en Claude, con `window.claude.use("db")`.

Abierta fuera de Claude, la página carga pero no tiene de dónde leer ni guardar datos. Para usarla en otro servidor hay que reemplazar esa parte por una base de datos propia.
