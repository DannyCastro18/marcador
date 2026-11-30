# Mundialito de Fútbol — Colegio Los Andes

Aplicación web completa: frontend HTML/CSS/JavaScript y backend Node.js + Express. La vista pública no requiere cuenta; las operaciones administrativas están protegidas con JWT.

## Requisitos
- Node.js 18 o superior
- npm

## Instalación
Desde una terminal dentro de la carpeta del proyecto:

```bash
npm install
```

## Configuración inicial
El proyecto incluye un `.env` de prueba para ejecutarlo localmente en el puerto 8080. Credenciales iniciales: usuario `admin`, contraseña `Andes2026*`. Cámbialas antes de publicar el sitio en internet. No subas `.env` a GitHub.

Para producción, configura variables de entorno propias: `PORT`, `JWT_SECRET` (mínimo 24 caracteres), `ADMIN_USER` y `ADMIN_PASSWORD`.

## Ejecutar
```bash
npm start
```
Abre http://localhost:8080. Para desarrollo con reinicio automático: `npm run dev`.

## Funcionalidades
- Consulta pública de grupos, tabla de posiciones y resultados.
- Inicio de sesión administrativo con contraseña cifrada (bcrypt) y token JWT.
- Crear grupos y equipos; renombrar equipos.
- Registrar y eliminar marcadores.
- Cálculo automático de PJ, G, E, P, GF, GC, DG y puntos.
- Criterio de orden: puntos, diferencia de goles, goles a favor, victorias y nombre.
- Marca los dos primeros puestos como zona de clasificación.
- Exportación de resultados a CSV.

## Datos y despliegue
Los datos se guardan en `data/db.json`, creado automáticamente. Realiza copias de seguridad de ese archivo. Este almacenamiento JSON está pensado para pruebas o un despliegue pequeño de una sola instancia. Para producción con varios administradores/instancias, migra a PostgreSQL o MySQL. Publica siempre con HTTPS y variables de entorno seguras.

## Estructura
```text
mundialito-los-andes/
├── public/
│   ├── assets/logo-colegio.png
│   ├── index.html
│   ├── styles.css
│   └── app.js
├── src/database.js
├── server.js
├── package.json
├── .env.example
└── README.md
```## Credenciales de acceso (proyecto listo para probar)
El ZIP incluye un archivo `.env` configurado para ejecutar en el puerto **8080**.

- Usuario: `admin`
- Contraseña inicial: `Andes2026*`

Cambia esta contraseña y el valor de `JWT_SECRET` antes de publicar la aplicación en internet. Para producción se recomienda usar `ADMIN_PASSWORD_HASH` generado con bcrypt en lugar de `ADMIN_PASSWORD`.

No compartas el archivo `.env` ni lo subas a GitHub.




## Comprobación de esta versión
Se revisaron las rutas principales, la entrega de CSS/JS y el inicio de sesión local. El login responde correctamente con las credenciales configuradas en `.env`. Para evitar archivos estáticos antiguos en el navegador, `index.html` usa versión `v=3` en CSS y JavaScript.

Si el navegador muestra una versión anterior, reinicia el servidor y recarga con `Ctrl + F5`.

## Importante sobre los datos
Conserva `data/db.json`: contiene los grupos, equipos y resultados registrados. Haz una copia antes de editar o reemplazarlo.
