# Cabeceras de seguridad de todas las respuestas (ver nginx.conf).
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "DENY" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
# Cloud Run solo sirve por HTTPS; esto evita que el navegador intente HTTP.
add_header Strict-Transport-Security "max-age=31536000" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
# Solo scripts propios, y solo dos destinos para fetch: la API y el inicio de
# sesión de Identity Platform. Un script inyectado no podría mandar el token a
# otro sitio. __ORIGEN_API__ lo reemplaza el Dockerfile con el origen de
# VITE_API_URL. 'unsafe-inline' en estilos solo por los atributos style de los
# componentes; los scripts no lo tienen.
add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self' __ORIGEN_API__ https://identitytoolkit.googleapis.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" always;
