import { Badge } from './Badge'

/** De dónde salieron los datos que se están mostrando. */
export type Fuente = 'api' | 'ejemplo'

/**
 * Avisa cuando lo que hay en pantalla NO es la situación real.
 *
 * Los datos de la API son el caso normal y no llevan marca: con todas las
 * pantallas leyendo de la API, un «Datos en vivo» en cada una era ruido, y
 * además sugería que alguna otra no lo estaba. La marca queda solo para la
 * excepción: los datos de ejemplo del prototipo (sin `VITE_API_URL`), que
 * alguien podría tomar por la postura real.
 */
export function FuenteDeDatos({ fuente }: { fuente: Fuente }) {
  return fuente === 'api' ? null : <Badge tone="warning">Datos de ejemplo</Badge>
}
