import { cloudRooms } from './cloudRooms'
import { hasFirebase } from './firebase'
import { localRooms } from './localRooms'

/**
 * Game rooms live in Firestore when the project is configured, otherwise in
 * this browser (several tabs can still play against each other).
 * Both backends expose the same calls and emit the same room view.
 */
export const rooms = hasFirebase ? cloudRooms : localRooms
