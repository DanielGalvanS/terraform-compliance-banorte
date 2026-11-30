import {
  createRemoteJWKSet,
  jwtVerify,
  SignJWT,
  type JWTPayload,
  type JWTVerifyGetKey,
} from 'jose'
import { Identidad, type Rol } from '../model/esquemas.ts'

/**
 * Convierte un token en una identidad, o en null si no es válido.
 *
 * Es una interfaz para que las rutas no sepan de dónde salen los tokens: hoy
 * los firma la propia API (modo local) y con GCP los emitirá el proveedor de
 * identidad (modo jwks). Cambiar de uno a otro no toca ninguna ruta.
 */
export type Verificador = {
  verificar(token: string): Promise<Identidad | null>
}

export const EMISOR_LOCAL = 'compliance-ops-local'
export const AUDIENCIA_API = 'compliance-ops-api'

/**
 * Lee la identidad de los claims. Un token sin rol válido no autoriza nada.
 *
 * Identity Platform pone en `name` el displayName del usuario, y si nadie lo
 * llenó no manda el claim. Entonces se usa el correo: el nombre es lo que
 * queda en la evidencia, y un correo identifica mejor que nada.
 */
function identidadDe(claims: JWTPayload): Identidad | null {
  const email = typeof claims['email'] === 'string' ? claims['email'] : undefined
  const resultado = Identidad.safeParse({
    sujeto: claims.sub,
    nombre: claims['name'] ?? email,
    rol: claims['rol'],
    ...(email === undefined ? {} : { email }),
  })
  return resultado.success ? resultado.data : null
}

/** Tokens HS256 firmados por esta misma API. Solo para desarrollo y pruebas. */
export function verificadorLocal(secreto: string): Verificador {
  const llave = new TextEncoder().encode(secreto)
  return {
    async verificar(token) {
      try {
        const { payload } = await jwtVerify(token, llave, {
          algorithms: ['HS256'],
          issuer: EMISOR_LOCAL,
          audience: AUDIENCIA_API,
        })
        return identidadDe(payload)
      } catch {
        return null
      }
    },
  }
}

/** Firma un token local. Lo usan /sesion, `npm run token` y las pruebas. */
export async function emitirTokenLocal(
  secreto: string,
  identidad: Identidad,
  duracion: string = '8h',
): Promise<string> {
  return new SignJWT({
    name: identidad.nombre,
    rol: identidad.rol,
    ...(identidad.email === undefined ? {} : { email: identidad.email }),
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(identidad.sujeto)
    .setIssuer(EMISOR_LOCAL)
    .setAudience(AUDIENCIA_API)
    .setIssuedAt()
    .setExpirationTime(duracion)
    .sign(new TextEncoder().encode(secreto))
}

/**
 * Tokens del proveedor de identidad, verificados con sus llaves públicas.
 *
 * El rol sale del claim `rol`. El proveedor es quien lo asigna; si el token no
 * lo trae, la petición no tiene permisos, en vez de suponer uno por defecto.
 * Solo se aceptan algoritmos asimétricos: con HS256 cualquiera que conociera
 * un secreto compartido podría firmar.
 */
export function verificadorJwks(opciones: {
  url: string
  emisor: string
  audiencia: string
}): Verificador {
  const llaves = createRemoteJWKSet(new URL(opciones.url))
  return {
    async verificar(token) {
      try {
        const { payload } = await jwtVerify(token, llaves, {
          algorithms: ['RS256', 'ES256'],
          issuer: opciones.emisor,
          audience: opciones.audiencia,
        })
        return identidadDe(payload)
      } catch {
        return null
      }
    },
  }
}

/** Quien emite los ID tokens de cuentas de servicio de Google, y sus llaves. */
export const EMISORES_GOOGLE = ['https://accounts.google.com', 'accounts.google.com']
export const JWKS_GOOGLE = 'https://www.googleapis.com/oauth2/v3/certs'

/**
 * Los únicos roles que puede tener una cuenta de servicio. Una máquina nunca
 * decide excepciones ni cambia estados: eso queda para personas.
 */
export const ROLES_DE_SERVICIO = ['Pipeline', 'Agente'] as const satisfies readonly Rol[]

/**
 * Lee AUTH_SERVICIOS: `correo=Rol,correo=Rol`. Lanza si el formato o un rol
 * no son válidos, para que la API no arranque con una lista mal escrita.
 */
export function leerServicios(texto: string): Map<string, Rol> {
  const cuentas = new Map<string, Rol>()
  for (const parte of texto.split(',').map((p) => p.trim()).filter(Boolean)) {
    const [correo, rol] = parte.split('=').map((p) => p.trim())
    if (correo === undefined || !correo.endsWith('.gserviceaccount.com') || rol === undefined) {
      throw new Error(`«${parte}» no es correo-de-cuenta-de-servicio=Rol`)
    }
    if (!(ROLES_DE_SERVICIO as readonly string[]).includes(rol)) {
      throw new Error(`${correo}: una cuenta de servicio solo puede ser ${ROLES_DE_SERVICIO.join(' o ')}`)
    }
    cuentas.set(correo, rol as Rol)
  }
  return cuentas
}

/**
 * ID tokens de Google para cuentas de servicio: lo que obtiene el pipeline
 * desde GitHub Actions con Workload Identity Federation, sin llaves ni
 * contraseñas, y que vence en una hora.
 *
 * Solo autoriza a las cuentas de la lista, con el rol que la lista dice; el
 * token no puede pedir otro. La audiencia es propia de esta API: un token
 * emitido para otro servicio no sirve aquí.
 */
export function verificadorServicios(opciones: {
  cuentas: Map<string, Rol>
  audiencia: string
  llaves?: JWTVerifyGetKey
}): Verificador {
  const llaves = opciones.llaves ?? createRemoteJWKSet(new URL(JWKS_GOOGLE))
  return {
    async verificar(token) {
      try {
        const { payload } = await jwtVerify(token, llaves, {
          algorithms: ['RS256'],
          issuer: EMISORES_GOOGLE,
          audience: opciones.audiencia,
        })
        const email = payload['email']
        if (typeof email !== 'string' || payload['email_verified'] !== true) return null
        const rol = opciones.cuentas.get(email)
        if (rol === undefined || payload.sub === undefined) return null
        return { sujeto: payload.sub, nombre: email, rol, email }
      } catch {
        return null
      }
    },
  }
}

/**
 * Prueba varios verificadores en orden y se queda con el primero que acepta.
 * Cada uno exige su propio emisor, así que un token solo puede valer en uno.
 */
export function verificadorCompuesto(verificadores: Verificador[]): Verificador {
  return {
    async verificar(token) {
      for (const v of verificadores) {
        const identidad = await v.verificar(token)
        if (identidad !== null) return identidad
      }
      return null
    },
  }
}
